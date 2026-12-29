import { SELECTORS, STYLE_CHANGE_KEYS, STORAGE_KEYS, CAPTION_SELECTOR } from './src/domain/constants.js';
import { loadStyle, updateDynamicStyles, currentStyle } from './src/presentation/content/style-manager.js';
import {
  initPanelFinder, scheduleTranslation, removeAllTranslations,
  applyDisplayModeAll, retranslateAll, getLectureContext,
} from './src/presentation/content/transcript-manager.js';
import { initCaptionFinder, refreshCaption, getCaptionDebug, getCaptionCacheEntry } from './src/presentation/content/caption-manager.js';
import { setupNavigationHandler } from './src/presentation/content/navigation-handler.js';
import { initVttBridge, setActiveLang, onRequestStatus, resetFailures, currentLectureKey, currentLectureId, onProgress, getDiagnostics } from './src/presentation/content/vtt-bridge.js';
import { setBadgeEnabled, setBadgeLang, setBadgeError, setBadgeProgress } from './src/presentation/content/badge-manager.js';
import { initReviewPrompt, onLectureTranslated } from './src/presentation/content/review-prompt.js';
import { resolveCode } from './src/domain/languages.js';
import en from './locales/en.json';
import ko from './locales/ko.json';
import ja from './locales/ja.json';
import { setCatalogs, setLocale } from './src/shared/i18n.js';

setCatalogs({ en, ko, ja });

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;

  if (changes[STORAGE_KEYS.ENABLED]) {
    setBadgeEnabled(changes[STORAGE_KEYS.ENABLED].newValue);
    if (changes[STORAGE_KEYS.ENABLED].newValue === false) {
      removeAllTranslations();
      return;
    }
    const panel = document.querySelector(SELECTORS.panel);
    if (panel) scheduleTranslation(panel);
  }

  const RETRY_ON_CHANGE = [STORAGE_KEYS.PROVIDER, STORAGE_KEYS.GEMINI_API_KEY, STORAGE_KEYS.CLAUDE_API_KEY,
    STORAGE_KEYS.CLAUDE_CODE_URL, STORAGE_KEYS.GEMINI_MODEL, STORAGE_KEYS.CLAUDE_MODEL, STORAGE_KEYS.CLAUDE_CODE_MODEL];
  if (changes[STORAGE_KEYS.ENABLED]?.newValue !== false && [STORAGE_KEYS.ENABLED, ...RETRY_ON_CHANGE].some(k => changes[k] && changes[k].oldValue !== changes[k].newValue)) {
    setBadgeError(null);
    resetFailures();
  }

  if (changes[STORAGE_KEYS.TARGET_LANG]) {
    const code = resolveCode(changes[STORAGE_KEYS.TARGET_LANG].newValue);
    setActiveLang(code);
    setBadgeLang(code);
  }

  if (changes[STORAGE_KEYS.UI_LANG]) {
    setLocale(changes[STORAGE_KEYS.UI_LANG].newValue);
    setBadgeLang();
  }

  const hasStyleChange = Object.keys(changes).some(k => STYLE_CHANGE_KEYS.has(k));
  if (hasStyleChange) {
    loadStyle().then(() => {
      updateDynamicStyles();
      applyDisplayModeAll();
      refreshCaption();
    });
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'RETRANSLATE_ALL') {
    retranslateAll().then(sendResponse);
    return true;
  }

  if (message.type === 'GET_LECTURE_INFO') {
    sendResponse(getLectureContext());
  }
});

onRequestStatus(({ key, error, failedCount, okCount }) => {
  if (key !== currentLectureKey()) return;
  if (error && error.code !== 'PARSE_ERROR' && error.code !== 'DISABLED') setBadgeError(error.code);
  else if (failedCount === 0 || okCount > 0) setBadgeError(null);
});

onProgress((p) => {
  setBadgeProgress(p);
  if (p && p.done >= p.total && p.translated > 0) onLectureTranslated(currentLectureId());
});

initReviewPrompt();

window.addEventListener('message', (event) => {
  if (event.source !== window || event.data?.type !== 'UDEMY_TRANSLATOR_DIAG') return;
  const norm = s => (s || '').replace(/\s+/g, ' ').trim();
  const captionDebug = getCaptionDebug();
  const capEl = document.querySelector(CAPTION_SELECTOR);
  const shown = capEl ? norm([...capEl.childNodes].filter(n => !n.classList?.contains('caption-original')).map(n => n.textContent).join('')) : '';
  const captionText = captionDebug.applied && norm(captionDebug.applied.translated) === shown ? captionDebug.applied.original : shown;
  const panel = document.querySelector(SELECTORS.panel);
  const activeSpan = panel?.querySelector(`p[data-purpose="transcript-cue-active"] ${SELECTORS.cueText}`);
  const activeRowText = activeSpan ? norm(activeSpan.dataset.original || activeSpan.textContent) : null;
  const video = document.querySelector('video');
  const report = {
    version: chrome.runtime.getManifest().version,
    path: location.pathname,
    displayMode: currentStyle.displayMode,
    videoTime: video ? Number(video.currentTime.toFixed(2)) : null,
    captionShownText: shown,
    captionOriginalText: captionText,
    panel: panel ? {
      rows: panel.querySelectorAll(SELECTORS.cueAll).length,
      activeRowText,
      activeRowEqualsCaption: activeRowText === captionText,
    } : null,
    panelCacheForCaption: getCaptionCacheEntry(captionText),
    captionElement: captionDebug,
    ...getDiagnostics(captionText),
  };
  console.log(`[UdemyTranslator:DIAG]
${JSON.stringify(report, null, 2)}`);
});

setupNavigationHandler();

console.log('[UdemyTranslator] content script loaded');

initVttBridge();

loadStyle().then(async () => {
  console.log('[UdemyTranslator] style loaded, initializing...');
  updateDynamicStyles();
  const s = await chrome.storage.local.get([STORAGE_KEYS.ENABLED, STORAGE_KEYS.TARGET_LANG, STORAGE_KEYS.UI_LANG]);
  setLocale(s[STORAGE_KEYS.UI_LANG]);
  setActiveLang(resolveCode(s[STORAGE_KEYS.TARGET_LANG]));
  setBadgeLang(resolveCode(s[STORAGE_KEYS.TARGET_LANG]));
  setBadgeEnabled(s[STORAGE_KEYS.ENABLED]);
  initPanelFinder();
  initCaptionFinder();
}).catch(err => {
  console.error('[UdemyTranslator] loadStyle failed:', err);
});
