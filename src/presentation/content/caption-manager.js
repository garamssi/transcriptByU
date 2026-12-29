import { SELECTORS, CAPTION_SELECTOR } from '../../domain/constants.js';
import { isAlreadyTargetLanguage } from '../../domain/language-detect.js';
import { currentStyle } from './style-manager.js';
import { getVttTranslation, getActiveLang } from './vtt-bridge.js';
import { showBadge, hideBadge, removeBadge } from './badge-manager.js';

let captionFinderObserver = null;
let currentCaptionEl = null;

const OBSERVE_OPTS = { childList: true, characterData: true, subtree: true };
const captionObserver = new MutationObserver(() => {
  if (currentCaptionEl) replaceCaptionText(currentCaptionEl);
});

const translationMapCache = new Map();

export function updateCaptionCache(original, translated) {
  translationMapCache.set(original, translated);
}

export function clearCaptionCache() {
  translationMapCache.clear();
}

const appliedText = new WeakMap();

const normalize = s => s.replace(/\s+/g, ' ').trim();

const lookupLog = [];
function logLookup(entry) {
  lookupLog.push({ at: new Date().toISOString().slice(11, 23), ...entry });
  if (lookupLog.length > 20) lookupLog.shift();
}

export function getCaptionDebug() {
  const liveEl = document.querySelector(CAPTION_SELECTOR);
  return {
    observedElementIsLive: !!currentCaptionEl && currentCaptionEl === liveEl,
    observedElementConnected: !!currentCaptionEl?.isConnected,
    liveElementHtml: liveEl ? liveEl.outerHTML.slice(0, 400) : null,
    applied: liveEl ? appliedText.get(liveEl) || null : null,
    recentLookups: [...lookupLog],
  };
}

export function getCaptionCacheEntry(text) {
  return translationMapCache.has(text) ? translationMapCache.get(text) : null;
}

function ownTextNodes(captionEl) {
  const nodes = [];
  const walker = document.createTreeWalker(captionEl, NodeFilter.SHOW_TEXT, {
    acceptNode: n => n.parentElement?.closest('.caption-original')
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  while (walker.nextNode()) nodes.push(walker.currentNode);
  return nodes;
}

function writeCaption(captionEl, nodes, mainText, subText) {
  if (mainText != null) {
    nodes.forEach((n, i) => {
      const v = i === 0 ? mainText : '';
      if (n.nodeValue !== v) n.nodeValue = v;
    });
  }
  let origLine = captionEl.querySelector('.caption-original');
  if (subText) {
    if (!origLine) {
      origLine = document.createElement('div');
      origLine.className = 'caption-original';
      captionEl.appendChild(origLine);
    }
    if (origLine.textContent !== subText) origLine.textContent = subText;
  } else if (origLine) {
    origLine.remove();
  }
}

export function replaceCaptionText(captionEl) {
  if (!captionEl) return;

  const nodes = ownTextNodes(captionEl);
  const raw = normalize(nodes.map(n => n.nodeValue).join(''));
  const applied = appliedText.get(captionEl);
  const ours = !!applied && raw === applied.translated;
  const originalText = ours ? applied.original : raw;

  const restore = () => {
    withObserverPaused(() => writeCaption(captionEl, nodes, ours ? originalText : null, null));
    appliedText.delete(captionEl);
  };

  if (!originalText) { restore(); return; }

  if (currentStyle.displayMode === 'original') {
    hideBadge();
    restore();
    return;
  }

  const fromTranscript = getVttTranslation(originalText);
  const translated = fromTranscript || translationMapCache.get(originalText);
  logLookup({ text: originalText.slice(0, 120), via: fromTranscript ? 'transcript' : translated ? 'panelCache' : null });
  if (!translated) {
    restore();
    if (isAlreadyTargetLanguage(originalText, getActiveLang())) hideBadge();
    else showBadge(captionEl);
    return;
  }

  showBadge(captionEl);
  withObserverPaused(() => {
    writeCaption(captionEl, nodes, translated,
      currentStyle.displayMode === 'both' ? originalText : null);
  });
  appliedText.set(captionEl, { original: originalText, translated: normalize(translated) });
}

export function refreshCaption() {
  if (currentCaptionEl) replaceCaptionText(currentCaptionEl);
}

function withObserverPaused(fn) {
  captionObserver.disconnect();
  fn();
  if (currentCaptionEl) captionObserver.observe(currentCaptionEl, OBSERVE_OPTS);
}

function observeCaption(captionEl) {
  if (currentCaptionEl === captionEl) return;
  currentCaptionEl = captionEl;
  captionObserver.disconnect();
  captionObserver.observe(captionEl, OBSERVE_OPTS);
  replaceCaptionText(captionEl);
}

document.addEventListener('vtt-translations-ready', () => {
  if (currentCaptionEl) replaceCaptionText(currentCaptionEl);
});

export function initCaptionFinder() {
  if (captionFinderObserver) captionFinderObserver.disconnect();
  currentCaptionEl = null;

  const existing = document.querySelector(CAPTION_SELECTOR);
  if (existing) observeCaption(existing);

  captionFinderObserver = new MutationObserver((mutations) => {
    const relevant = mutations.some(m =>
      Array.from(m.addedNodes).some(n =>
        n.nodeType === 1 &&
        (n.matches?.(CAPTION_SELECTOR) || n.querySelector?.(CAPTION_SELECTOR))
      )
    );
    if (!relevant) return;

    const captionEl = document.querySelector(CAPTION_SELECTOR);
    if (captionEl) observeCaption(captionEl);
  });

  captionFinderObserver.observe(document.body, {
    childList: true,
    subtree: true
  });
}

export function cleanup() {
  captionObserver.disconnect();
  if (captionFinderObserver) captionFinderObserver.disconnect();
  captionFinderObserver = null;
  currentCaptionEl = null;
  removeBadge();
}
