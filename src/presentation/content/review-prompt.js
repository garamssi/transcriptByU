import { t } from '../../shared/i18n.js';
import {
  recordLecture, shouldPrompt, isFinished, markShown, markAnswered, REVIEW_URL,
} from '../../domain/review-prompt.js';
import { getReviewState, saveReviewState } from '../../infrastructure/chrome/review-store.js';
import { doneBadge, onDoneBadgeChange } from './badge-manager.js';

const AUTO_HIDE_MS = 10_000;
const FADE_MS = 200;

let promptEl = null;
let finished = false;
let queue = Promise.resolve();

function update(transition) {
  queue = queue.then(async () => {
    const stored = await getReviewState();
    const next = transition(stored);
    if (next !== stored) await saveReviewState(next);
    finished = isFinished(next);
  }).catch(err => console.warn('[UdemyTranslator] review prompt failed:', err?.message || err));
  return queue;
}

const promptIfDue = (state) => (shouldPrompt(state) && show() ? markShown(state) : state);

export function initReviewPrompt() {
  onDoneBadgeChange((badge) => {
    if (!badge) hideReviewPrompt();
    else if (!finished) update(promptIfDue);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !finished && doneBadge()) update(promptIfDue);
  });
}

export function onLectureTranslated(lectureId) {
  if (finished) return queue;
  return update(state => promptIfDue(recordLecture(state, lectureId)));
}

function show() {
  const badge = doneBadge();
  if (!badge || promptEl || document.visibilityState !== 'visible') return false;

  const el = document.createElement('div');
  el.className = 'udemy-translator-review';
  el.setAttribute('role', 'dialog');
  el.style.setProperty('--utr-life', `${AUTO_HIDE_MS}ms`);
  el.innerHTML = '<svg class="utr-ring" viewBox="0 0 20 20" aria-hidden="true">' +
    '<circle class="utr-ring-track" cx="10" cy="10" r="8"/>' +
    '<circle class="utr-ring-left" cx="10" cy="10" r="8" pathLength="100"/></svg>' +
    '<p class="utr-title"></p><p class="utr-body"></p>' +
    '<div class="utr-actions"><button type="button" class="utr-btn utr-primary"></button>' +
    '<button type="button" class="utr-btn utr-ghost"></button></div>';
  el.querySelector('.utr-title').textContent = t('review.title');
  el.querySelector('.utr-body').textContent = t('review.body');
  const [writeBtn, neverBtn] = el.querySelectorAll('button');
  writeBtn.textContent = t('review.write');
  neverBtn.textContent = t('review.never');

  const answer = () => {
    update(markAnswered);
    hideReviewPrompt();
  };
  writeBtn.addEventListener('click', () => {
    window.open(REVIEW_URL, '_blank', 'noopener');
    answer();
  });
  neverBtn.addEventListener('click', answer);
  for (const type of ['click', 'dblclick', 'mousedown', 'pointerdown']) {
    el.addEventListener(type, e => e.stopPropagation());
  }
  el.querySelector('.utr-ring-left').addEventListener('animationend', hideReviewPrompt);

  const video = document.querySelector('video')?.getBoundingClientRect();
  const at = badge.getBoundingClientRect();
  el.classList.toggle('utr-up', !!video && video.bottom - at.bottom < at.top - video.top);

  badge.appendChild(el);
  promptEl = el;
  return true;
}

function hideReviewPrompt() {
  const el = promptEl;
  if (!el) return;
  promptEl = null;
  el.classList.add('utr-leaving');
  setTimeout(() => el.remove(), FADE_MS);
}
