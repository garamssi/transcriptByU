import { SELECTORS, LECTURE_SELECTORS, ORIGINAL_CLASS, SETTLE_DELAY_MS, CAPTION_SELECTOR } from '../../domain/constants.js';
import { currentStyle } from './style-manager.js';
import { replaceCaptionText, updateCaptionCache, clearCaptionCache } from './caption-manager.js';
import { getVttTranslation, requestTranslations, currentLectureKey, isRequestable, resetTracking, setLectureScript, unitsForCues, resolveCueIndices } from './vtt-bridge.js';

let observer = null;
let panelFinderObserver = null;
let currentPanel = null;
let settleTimer = null;

const PANEL_OBSERVE_OPTS = { childList: true, subtree: true };

function pauseObserver() {
  if (observer) observer.disconnect();
}

function resumeObserver() {
  if (observer && currentPanel) observer.observe(currentPanel, PANEL_OBSERVE_OPTS);
}

export function getLectureContext() {
  const result = { course: '', lecture: '', section: '' };
  const courseMatch = location.pathname.match(/\/course\/([^/]+)/);
  if (courseMatch) result.course = courseMatch[1];
  const lectureEl = document.querySelector(LECTURE_SELECTORS.currentItem);
  if (lectureEl) result.lecture = lectureEl.textContent.trim();

  const currentLi = document.querySelector('li[aria-current="true"]');
  if (currentLi) {
    const sectionPanel = currentLi.closest(LECTURE_SELECTORS.sectionPanel);
    if (sectionPanel) {
      const titleEl = sectionPanel.querySelector(LECTURE_SELECTORS.sectionTitle);
      if (titleEl) result.section = titleEl.textContent.trim();
    }
  }
  return result;
}

export function applyDisplayMode(container) {
  const cueTextSpan = container.querySelector(SELECTORS.cueText);
  if (!cueTextSpan) return;
  const parent = cueTextSpan.closest('p') || cueTextSpan.parentElement;
  const originalEl = parent.querySelector(`.${ORIGINAL_CLASS}`);
  const hasTranslation = cueTextSpan.dataset.original;

  if (!hasTranslation) return;

  if (currentStyle.displayMode === 'original') {
    cueTextSpan.textContent = cueTextSpan.dataset.original;
    if (originalEl) originalEl.style.display = 'none';
  } else if (currentStyle.displayMode === 'translation') {
    cueTextSpan.textContent = cueTextSpan.dataset.translated ?? cueTextSpan.dataset.original;
    if (originalEl) originalEl.style.display = 'none';
  } else {
    cueTextSpan.textContent = cueTextSpan.dataset.translated ?? cueTextSpan.dataset.original;
    if (originalEl) originalEl.style.display = '';
  }
}

export function applyDisplayModeAll() {
  const panel = document.querySelector(SELECTORS.panel);
  if (!panel) return;
  pauseObserver();
  panel.querySelectorAll(SELECTORS.cueAll).forEach(cue => {
    const container = cue.closest('[class*="cue-container"]') || cue;
    applyDisplayMode(container);
  });
  resumeObserver();
}

function getOrCreateOriginalEl(textSpan) {
  const next = textSpan.nextElementSibling;
  if (next?.classList.contains(ORIGINAL_CLASS)) return next;

  const parent = textSpan.closest('p') || textSpan.parentElement;
  const existing = parent.querySelectorAll(`.${ORIGINAL_CLASS}`);
  if (existing.length > 1) {
    for (let i = 1; i < existing.length; i++) existing[i].remove();
  }
  if (existing.length > 0) return existing[0];

  const el = document.createElement('span');
  el.className = ORIGINAL_CLASS;
  textSpan.after(el);
  return el;
}

export function collectCues(panel) {
  const cues = panel.querySelectorAll(SELECTORS.cueAll);
  const items = [];
  cues.forEach(cue => {
    const textSpan = cue.querySelector(SELECTORS.cueText);
    if (!textSpan) return;
    const text = (textSpan.dataset.original || textSpan.textContent).replace(/\s+/g, ' ').trim();
    if (!text) return;
    const container = cue.closest('[class*="cue-container"]') || cue;
    items.push({ text, container, textSpan });
  });
  return items;
}

export function getUntranslatedCues(cueItems) {
  const key = currentLectureKey();
  const indices = resolveCueIndices(cueItems.map(({ text }) => text), key);
  cueItems.forEach((item, n) => { item.index = indices[n]; });
  return cueItems.filter(({ text, textSpan, container, index }) => {
    if (textSpan.dataset.original) return false;
    const parent = textSpan.closest('p') || textSpan.parentElement;
    const origEl = parent.querySelector(`.${ORIGINAL_CLASS}`);
    if (origEl) return false;

    const panelText = getVttTranslation(text, key, { panel: true, index });
    if (panelText !== null) {
      applyTranslation(textSpan, container, panelText, getVttTranslation(text, key, { index }));
      return false;
    }
    return true;
  });
}

export function applyTranslation(textSpan, container, translation, captionText = translation) {
  if (!textSpan.dataset.original) {
    textSpan.dataset.original = textSpan.textContent.trim();
  }
  textSpan.dataset.translated = translation;

  updateCaptionCache(textSpan.dataset.original.replace(/\s+/g, ' ').trim(), captionText);

  if (currentStyle.displayMode !== 'original') {
    textSpan.textContent = translation;
  }

  const originalEl = getOrCreateOriginalEl(textSpan);
  originalEl.textContent = textSpan.dataset.original;

  applyDisplayMode(container);
}

let isApplying = false;

function applyVttTranslations(panel) {
  if (isApplying) return;
  isApplying = true;
  pauseObserver();

  let toRequest = [];
  try {
    const cueItems = collectCues(panel);
    setLectureScript(cueItems.map(({ text }) => text), 'dom');
    const untranslated = getUntranslatedCues(cueItems);

    toRequest = unitsForCues(untranslated.map(({ text }) => text), currentLectureKey(), untranslated.map(({ index }) => index))
      .filter(text => text && isRequestable(text));

    const captionEl = document.querySelector(CAPTION_SELECTOR);
    if (captionEl) replaceCaptionText(captionEl);
  } finally {
    resumeObserver();
    isApplying = false;
  }

  if (toRequest.length > 0) {
    console.log(`[UdemyTranslator] auto-translate: requesting ${toRequest.length} sentence units`);
    requestTranslations(toRequest)
      .then(({ count }) => {
        if (count > 0) scheduleTranslation(panel);
      })
      .catch(err => {
        console.error('[UdemyTranslator] auto-translate request failed:', err?.message || err);
      });
  }
}

document.addEventListener('vtt-translations-ready', () => {
  if (currentPanel) scheduleTranslation(currentPanel);
});

export function scheduleTranslation(panel) {
  clearTimeout(settleTimer);
  settleTimer = setTimeout(() => {
    applyVttTranslations(panel);
  }, SETTLE_DELAY_MS);
}

function initPanel(panel) {
  if (currentPanel === panel && observer) return;

  if (observer) observer.disconnect();
  currentPanel = panel;

  scheduleTranslation(panel);

  observer = new MutationObserver((mutations) => {
    const hasNewCue = mutations.some(m =>
      m.type === 'childList' &&
      Array.from(m.addedNodes).some(n =>
        n.nodeType === 1 &&
        (n.matches?.('[class*="cue-container"]') ||
         n.querySelector?.('[data-purpose="cue-text"]'))
      )
    );

    if (hasNewCue) {
      scheduleTranslation(panel);
    }
  });

  observer.observe(panel, PANEL_OBSERVE_OPTS);
}

export function initPanelFinder() {
  if (panelFinderObserver) panelFinderObserver.disconnect();
  currentPanel = null;

  const existing = document.querySelector(SELECTORS.panel);
  console.log('[UdemyTranslator] initPanelFinder, panel:', existing ? 'FOUND' : 'NOT FOUND');
  if (existing) initPanel(existing);

  panelFinderObserver = new MutationObserver((mutations) => {
    const relevant = mutations.some(m =>
      [...m.addedNodes, ...m.removedNodes].some(n =>
        n.nodeType === 1 &&
        (n.matches?.('[data-purpose="transcript-panel"]') ||
         n.querySelector?.('[data-purpose="transcript-panel"]'))
      )
    );
    if (!relevant) return;

    const panel = document.querySelector(SELECTORS.panel);
    if (panel) {
      initPanel(panel);
    } else if (currentPanel) {
      if (observer) observer.disconnect();
      currentPanel = null;
    }
  });

  panelFinderObserver.observe(document.body, {
    childList: true,
    subtree: true
  });
}

export function removeAllTranslations() {
  pauseObserver();
  document.querySelectorAll(`${SELECTORS.cueText}[data-original]`).forEach(span => {
    span.textContent = span.dataset.original;
    delete span.dataset.original;
    delete span.dataset.translated;
  });
  document.querySelectorAll(`.${ORIGINAL_CLASS}`).forEach(el => el.remove());
  clearCaptionCache();
  resumeObserver();
}

export async function retranslateAll() {
  console.log('[UdemyTranslator] retranslateAll() called');
  const panel = document.querySelector(SELECTORS.panel);
  if (!panel) return { count: 0, failed: 0, error: null };

  const cueItems = collectCues(panel);
  if (cueItems.length === 0) return { count: 0, failed: 0, error: null };

  setLectureScript(cueItems.map(({ text }) => text), 'dom');
  const texts = unitsForCues(cueItems.map(({ text }) => text));
  resetTracking(texts);

  const { fresh, failedTexts, error } = await requestTranslations(texts, { force: true });

  if (fresh > 0) {
    pauseObserver();
    for (const { textSpan } of cueItems) {
      if (textSpan.dataset.original) {
        textSpan.textContent = textSpan.dataset.original;
        delete textSpan.dataset.original;
        delete textSpan.dataset.translated;
      }
      const parent = textSpan.closest('p') || textSpan.parentElement;
      parent.querySelectorAll(`.${ORIGINAL_CLASS}`).forEach(el => el.remove());
    }
    clearCaptionCache();
    resumeObserver();
    applyVttTranslations(panel);
  }

  return { count: fresh, failed: failedTexts.length, error: error?.code || null };
}

export function cleanup() {
  if (observer) observer.disconnect();
  if (panelFinderObserver) panelFinderObserver.disconnect();
  currentPanel = null;
  clearTimeout(settleTimer);
  clearCaptionCache();
}
