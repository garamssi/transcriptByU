import { t, getLocale } from '../../shared/i18n.js';
import { languageName } from '../../shared/language-name.js';
import { DEFAULT_TARGET_CODE } from '../../domain/languages.js';

const MARK_SVG =
  '<svg viewBox="0 0 100 100" aria-hidden="true">' +
  '<rect x="4" y="4" width="92" height="92" rx="26" fill="#8B3DF5"/>' +
  '<path d="M31 26 L31 52 A19 19 0 0 0 69 52 L69 26" fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round"/>' +
  '<rect x="30" y="74" width="40" height="9" rx="4.5" fill="#fff"/>' +
  '<rect x="30" y="74" width="15" height="9" rx="4.5" fill="#3DF5C8"/>' +
  '</svg>';

let badgeEl = null;
let anchorEl = null;
let lang = DEFAULT_TARGET_CODE;
let enabled = true;
let errorCode = null;
let progress = null;

function progressState() {
  if (!progress?.total) return 'working';
  if (progress.done >= progress.total) return 'done';
  if (progress.gaveUp > 0 && progress.done + progress.gaveUp >= progress.total) return 'partial';
  return 'working';
}

function badgeText() {
  if (errorCode) {
    const key = `badge.error.${errorCode}`;
    const msg = t(key);
    return msg === key ? t('badge.error.generic') : msg;
  }
  const name = languageName(lang, getLocale());
  const state = progressState();
  if (state === 'done') return t('badge.done', { lang: name });
  if (state === 'partial') return t('badge.partial', { lang: name, failed: progress.gaveUp });
  if (progress?.total) {
    const percent = Math.min(99, Math.floor((progress.done / progress.total) * 100));
    return t('badge.translatingProgress', { lang: name, percent });
  }
  return t('badge.translatingTo', { lang: name });
}

function render() {
  if (badgeEl) {
    badgeEl.querySelector('.utb-text').textContent = badgeText();
    const state = errorCode ? 'error' : progressState();
    badgeEl.classList.toggle('utb-error', state === 'error');
    badgeEl.classList.toggle('utb-done', state === 'done');
    badgeEl.classList.toggle('utb-partial', state === 'partial');
  }
  notifyDoneBadge();
}

const doneBadgeListeners = new Set();
let lastDoneBadge = null;

export function doneBadge() {
  const visible = badgeEl?.isConnected && badgeEl.style.display !== 'none';
  return visible && !errorCode && progressState() === 'done' ? badgeEl : null;
}

export function onDoneBadgeChange(listener) {
  doneBadgeListeners.add(listener);
}

function notifyDoneBadge() {
  const badge = doneBadge();
  if (badge === lastDoneBadge) return;
  lastDoneBadge = badge;
  for (const l of doneBadgeListeners) {
    try { l(badge); } catch (_) { }
  }
}

function build() {
  const el = document.createElement('div');
  el.className = 'udemy-translator-badge';
  el.innerHTML = `${MARK_SVG}<span class="utb-text"></span><span class="utb-dot"></span>`;
  badgeEl = el;
  render();
  return el;
}

function mountTarget() {
  if (anchorEl && anchorEl.offsetParent) return anchorEl.offsetParent;
  const video = document.querySelector('video');
  return video?.parentElement || null;
}

export function setBadgeProgress(p) {
  progress = p;
  render();
}

export function setBadgeLang(l) {
  if (l) lang = l;
  render();
}

export function setBadgeError(code) {
  errorCode = code || null;
  render();
}

export function setBadgeEnabled(v) {
  enabled = v !== false;
  if (!enabled) hideBadge();
  else if (anchorEl) showBadge(anchorEl);
}

export function showBadge(anchor) {
  if (anchor) anchorEl = anchor;
  if (!enabled) return;
  const target = mountTarget();
  if (!target) return;
  if (!badgeEl) badgeEl = build();
  if (badgeEl.parentElement !== target) target.appendChild(badgeEl);
  badgeEl.style.display = 'inline-flex';
  notifyDoneBadge();
}

export function hideBadge() {
  if (badgeEl) badgeEl.style.display = 'none';
  notifyDoneBadge();
}

export function removeBadge() {
  if (badgeEl) {
    badgeEl.remove();
    badgeEl = null;
  }
  anchorEl = null;
  notifyDoneBadge();
}
