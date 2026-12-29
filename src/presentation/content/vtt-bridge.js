import { parseVtt } from '../../infrastructure/vtt/vtt-parser.js';
import { LRUCache } from '../../infrastructure/cache/lru-cache.js';
import { resolveCode, DEFAULT_TARGET_CODE } from '../../domain/languages.js';
import { buildSentenceUnits } from '../../domain/sentence-units.js';
import { getLectureContext } from './transcript-manager.js';
import { AUTO_RETRY_BASE_MS, AUTO_RETRY_MAX_ATTEMPTS, AUTO_RETRY_MAX_DELAY_MS, MAX_SCRIPT_CHARS } from '../../domain/constants.js';

const buckets = new LRUCache();
const processedUrls = new Set();
const inFlight = new Set();
const pendingRequests = new Map();
let requestSeq = 0;
const lectureScripts = new LRUCache();

export function setLectureScript(lines, source, times) {
  const id = currentLectureId();
  const existing = lectureScripts.get(id);
  if (existing && (existing.source === 'vtt' || source === 'dom')) return;
  const keep = lines.map((l, i) => !!l && l !== lines[i - 1]);
  const deduped = lines.filter((_, i) => keep[i]);
  if (deduped.length === 0) return;
  const positions = new Map();
  deduped.forEach((l, i) => {
    if (!positions.has(l)) positions.set(l, []);
    positions.get(l).push(i);
  });
  lectureScripts.set(id, {
    lines: deduped, source, positions,
    seg: buildSentenceUnits(deduped),
    times: times ? times.filter((_, i) => keep[i]) : null,
  });
  emitProgress();
}

const progressListeners = new Set();

export function onProgress(listener) {
  progressListeners.add(listener);
}

export function getProgress(key = currentLectureKey()) {
  const entry = scriptEntry(key);
  if (!entry) return null;
  const bucket = buckets.get(key);
  const track = tracker.get(key);
  const units = new Set(entry.seg.units);
  let done = 0, translated = 0, failed = 0, gaveUp = 0;
  for (const u of units) {
    const state = track?.get(u)?.state;
    if (bucket?.has(u)) { done++; translated++; }
    else if (state === 'done') done++;
    else if (state === 'failed') failed++;
    else if (state === 'gaveUp') gaveUp++;
  }
  return { total: units.size, done, translated, failed, gaveUp };
}

function emitProgress(p = getProgress()) {
  for (const l of progressListeners) {
    try { l(p); } catch (_) { }
  }
}

const scriptEntry = key => lectureScripts.get(key.slice(key.indexOf('::') + 2));

export function resolveCueIndices(cueTexts, key = currentLectureKey()) {
  const entry = scriptEntry(key);
  let cursor = 0;
  return cueTexts.map((text, n) => {
    const ps = entry?.positions.get(text);
    if (!ps) return undefined;
    if (n > 0 && text === cueTexts[n - 1] && cursor > 0) return cursor - 1;
    const i = ps.find(p => p >= cursor) ?? ps[0];
    cursor = i + 1;
    return i;
  });
}

let lastCaptionIndex = 0;

function resolveCaptionIndex(entry, text) {
  const ps = entry.positions.get(text);
  if (!ps) return undefined;
  let i = ps[0];
  if (ps.length > 1) {
    const video = document.querySelector('video');
    if (entry.times && video) {
      const t = video.currentTime;
      const dist = p => {
        const [s, e] = entry.times[p];
        return t < s ? s - t : t > e ? t - e : 0;
      };
      i = ps.reduce((best, p) => (dist(p) < dist(best) ? p : best), ps[0]);
    } else {
      i = ps.find(p => p >= lastCaptionIndex) ?? ps[0];
    }
  }
  lastCaptionIndex = i;
  return i;
}

export function unitsForCues(cueTexts, key = currentLectureKey(), indices = resolveCueIndices(cueTexts, key)) {
  const entry = scriptEntry(key);
  const units = new Set();
  cueTexts.forEach((text, n) => {
    const i = indices[n];
    const us = i === undefined ? [] : entry.seg.cueUnits[i];
    if (us.length === 0) units.add(text);
    else us.forEach(u => units.add(entry.seg.units[u]));
  });
  return [...units];
}

function vttSeconds(ts) {
  return ts.split(':').reduce((acc, part) => acc * 60 + parseFloat(part.replace(',', '.')), 0);
}

function scriptFor(key) {
  const script = scriptEntry(key)?.lines;
  if (!script) return undefined;
  const chars = script.reduce((n, l) => n + l.length + 1, 0);
  if (chars > MAX_SCRIPT_CHARS) {
    console.warn(`[UdemyTranslator:VTT] transcript too long for context (${chars} chars) — translating with references only`);
    return undefined;
  }
  return script;
}

let currentLang = DEFAULT_TARGET_CODE;

export function setActiveLang(lang) {
  if (lang) currentLang = lang;
}

export function getActiveLang() {
  return currentLang;
}

export function currentLectureKey() {
  return `${currentLang}::${currentLectureId()}`;
}

export function currentLectureId() {
  const m = location.pathname.match(/\/course\/([^/]+)\/learn\/lecture\/(\d+)/);
  return m ? `${m[1]}/${m[2]}` : location.pathname;
}

function getOrCreateBucket(key) {
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = new Map();
    buckets.set(key, bucket);
  }
  return bucket;
}

function looksLikeSubtitles(cues) {
  if (cues.length === 0) return false;
  const imageLike = cues.filter(c => /#xywh=|\.(jpe?g|png|webp)(\?|#|$)/i.test(c.text)).length;
  return imageLike / cues.length < 0.5;
}

export function initVttBridge() {
  window.addEventListener('message', async (event) => {
    if (event.source !== window) return;
    if (event.data?.type !== 'UDEMY_VTT_CAPTURED') return;

    const { vttText, url } = event.data;

    if (processedUrls.has(url)) return;
    processedUrls.add(url);

    console.log(`[UdemyTranslator:VTT] captured: ${url}`);

    try {
      const cues = parseVtt(vttText);
      if (cues.length === 0) {
        console.warn('[UdemyTranslator:VTT] no cues parsed');
        return;
      }

      if (!looksLikeSubtitles(cues)) {
        console.log(`[UdemyTranslator:VTT] skipped non-subtitle VTT (thumbnail/sprite): ${url.substring(0, 80)}`);
        return;
      }

      setLectureScript(cues.map(c => c.text), 'vtt', cues.map(c => [vttSeconds(c.startTime), vttSeconds(c.endTime)]));
      const units = unitsForCues(cues.map(c => c.text));
      console.log(`[UdemyTranslator:VTT] ${cues.length} cues → ${units.length} sentence units`);

      await requestTranslations(units);
      document.dispatchEvent(new Event('vtt-translations-ready'));
    } catch (err) {
      console.error(`[UdemyTranslator:VTT] error: ${err.message}`);
    }
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== 'TRANSLATE_PARTIAL') return;
    const key = pendingRequests.get(message.requestId);
    if (!key) return;
    const bucket = getOrCreateBucket(key);
    for (const [text, translation] of Object.entries(message.translations || {})) {
      if (translation) bucket.set(text, translation);
    }
    if (key === currentLectureKey()) {
      document.dispatchEvent(new Event('vtt-translations-ready'));
      emitProgress();
    }
  });

  window.postMessage({ type: 'UDEMY_VTT_BRIDGE_READY' }, window.location.origin);
}

const CONTEXT_WAIT_MS = 2000;
const CONTEXT_POLL_MS = 150;
const contextWaits = new Map();

async function waitForLectureContext() {
  const id = currentLectureId();
  let wait = contextWaits.get(id);
  if (!wait) {
    wait = (async () => {
      const deadline = Date.now() + CONTEXT_WAIT_MS;
      let ctx = getLectureContext();
      while ((!ctx.lecture || !ctx.section) && Date.now() < deadline) {
        await new Promise(r => setTimeout(r, CONTEXT_POLL_MS));
        ctx = getLectureContext();
      }
    })();
    contextWaits.set(id, wait);
  }
  await wait;
  return getLectureContext();
}

export async function requestTranslations(texts, { force = false } = {}) {
  const empty = { count: 0, fresh: 0, failedTexts: [], error: null };
  const uniqueTexts = [...new Set(texts)].filter(Boolean);
  if (uniqueTexts.length === 0) return empty;

  const { targetLang } = await chrome.storage.local.get('targetLang');
  const targetCode = resolveCode(targetLang);
  currentLang = targetCode;

  const key = currentLectureKey();

  const marker = t => `${key} ${t}`;
  const toSend = uniqueTexts.filter(t => !inFlight.has(marker(t)));
  if (toSend.length === 0) return empty;
  toSend.forEach(t => inFlight.add(marker(t)));
  const track = trackerFor(key);
  toSend.forEach(t => track.set(t, { attempts: track.get(t)?.attempts || 0, state: 'pending' }));

  const ctx = await waitForLectureContext();
  if (currentLectureKey() !== key) {
    toSend.forEach(t => { inFlight.delete(marker(t)); track.delete(t); });
    return empty;
  }

  const requestId = `${Date.now().toString(36)}-${++requestSeq}`;
  pendingRequests.set(requestId, key);

  let response;
  try {
    response = await chrome.runtime.sendMessage({
      type: 'TRANSLATE_BATCH',
      requestId,
      texts: toSend,
      script: scriptFor(key),
      targetCode,
      course: ctx.course,
      lecture: ctx.lecture,
      section: ctx.section,
      force,
    });
  } catch (err) {
    response = { error: { code: 'DISCONNECTED', message: err?.message } };
  } finally {
    toSend.forEach(t => inFlight.delete(marker(t)));
    pendingRequests.delete(requestId);
  }

  const error = response?.error || null;
  const results = response?.results || [];
  const bucket = getOrCreateBucket(key);
  let cachedCount = 0;
  let freshCount = 0;
  const failedTexts = [];
  let failCode = null;
  for (let i = 0; i < toSend.length; i++) {
    const r = results[i];
    if (r?.translation && r.error) {
      bucket.set(toSend[i], r.translation);
      failedTexts.push(toSend[i]);
      failCode = failCode || r.error;
      track.set(toSend[i], { state: 'done' });
    } else if (r?.translation) {
      bucket.set(toSend[i], r.translation);
      if (r.cached) cachedCount++;
      else freshCount++;
      track.set(toSend[i], { state: 'done' });
    } else if (r?.skipped) {
      track.set(toSend[i], { state: 'done' });
    } else {
      const code = r?.error || error?.code || 'UNKNOWN';
      failedTexts.push(toSend[i]);
      failCode = failCode || code;
      markFailed(track, toSend[i], code, error?.retryAfterMs);
    }
  }
  const resultError = error || (failCode ? { code: failCode } : null);

  if (error) {
    console.error(`[UdemyTranslator:VTT] translation error: ${error.code}${error.message ? ` — ${error.message}` : ''}`);
  }
  console.log(`[UdemyTranslator:VTT] ${freshCount + cachedCount}/${toSend.length} translations stored (cache hit: ${cachedCount}, fresh: ${freshCount}, failed: ${failedTexts.length})`);

  scheduleRetry();
  emitStatus({ key, error, failedCount: failedTexts.length, okCount: freshCount + cachedCount });
  if (key === currentLectureKey()) emitProgress();
  return { count: freshCount + cachedCount, fresh: freshCount, failedTexts, error: resultError };
}

const tracker = new Map();
let retryTimer = null;
const statusListeners = new Set();

const NO_AUTO_RETRY = new Set(['QUOTA_DAILY', 'AUTH', 'BAD_REQUEST', 'NOT_RUNNING', 'BLOCKED', 'DISABLED', 'NO_API_KEY']);

function trackerFor(key) {
  let m = tracker.get(key);
  if (!m) {
    m = new Map();
    tracker.set(key, m);
  }
  return m;
}

function markFailed(track, text, code, retryAfterMs) {
  const attempts = (track.get(text)?.attempts || 0) + 1;
  if (NO_AUTO_RETRY.has(code) || attempts >= AUTO_RETRY_MAX_ATTEMPTS) {
    track.set(text, { state: 'gaveUp', attempts, code });
    return;
  }
  const backoff = Math.min(AUTO_RETRY_BASE_MS * 2 ** (attempts - 1), AUTO_RETRY_MAX_DELAY_MS);
  track.set(text, { state: 'failed', attempts, code, nextRetryAt: Date.now() + Math.max(backoff, retryAfterMs || 0) });
}

export function isRequestable(text, key = currentLectureKey()) {
  return !tracker.get(key)?.has(text);
}

export function resetTracking(texts, key = currentLectureKey()) {
  const track = tracker.get(key);
  if (!track) return;
  for (const t of texts) track.delete(t);
}

export function resetFailures() {
  const now = Date.now();
  for (const track of tracker.values()) {
    for (const [text, s] of track) {
      if (s.state === 'failed' || s.state === 'gaveUp') {
        track.set(text, { state: 'failed', attempts: 0, code: s.code, nextRetryAt: now });
      }
    }
  }
  scheduleRetry();
}

export function onRequestStatus(listener) {
  statusListeners.add(listener);
}

function emitStatus(status) {
  for (const l of statusListeners) {
    try { l(status); } catch (_) { }
  }
}

function scheduleRetry() {
  clearTimeout(retryTimer);
  retryTimer = null;
  const track = tracker.get(currentLectureKey());
  if (!track) return;
  let earliest = Infinity;
  for (const s of track.values()) {
    if (s.state === 'failed' && s.nextRetryAt < earliest) earliest = s.nextRetryAt;
  }
  if (earliest === Infinity) return;
  retryTimer = setTimeout(retryDue, Math.max(0, earliest - Date.now()));
}

async function retryDue() {
  retryTimer = null;
  const track = tracker.get(currentLectureKey());
  if (!track) return;
  const now = Date.now();
  const due = [...track.entries()]
    .filter(([, s]) => s.state === 'failed' && s.nextRetryAt <= now)
    .map(([text]) => text);
  if (due.length === 0) {
    scheduleRetry();
    return;
  }
  console.log(`[UdemyTranslator:VTT] auto-retry: ${due.length} failed texts`);
  try {
    const { count } = await requestTranslations(due);
    if (count > 0) document.dispatchEvent(new Event('vtt-translations-ready'));
  } catch (err) {
    console.error(`[UdemyTranslator:VTT] auto-retry error: ${err?.message || err}`);
  }
}

export function getDiagnostics(captionText) {
  const key = currentLectureKey();
  const entry = scriptEntry(key);
  const bucket = buckets.get(key);
  const track = tracker.get(key);
  const states = {};
  track?.forEach(s => { states[s.state] = (states[s.state] || 0) + 1; });
  const unitInfo = u => ({
    text: entry.seg.units[u].slice(0, 120),
    translated: !!bucket?.has(entry.seg.units[u]),
    state: track?.get(entry.seg.units[u])?.state || null,
  });
  const positions = captionText && entry ? entry.positions.get(captionText) || null : null;
  const head = captionText ? captionText.split(' ').slice(0, 3).join(' ') : '';
  return {
    lectureKey: key,
    vttUrlsProcessed: [...processedUrls].map(u => u.slice(0, 140)),
    script: entry ? {
      source: entry.source,
      lines: entry.lines.length,
      hasTimes: !!entry.times,
      first3: entry.lines.slice(0, 3),
      units: entry.seg.units.length,
      unitsTranslated: entry.seg.units.filter(u => bucket?.has(u)).length,
    } : null,
    bucketSize: bucket?.size || 0,
    trackerStates: states,
    caption: captionText ? {
      exactMatchPositions: positions,
      unitsAtFirstMatch: positions ? entry.seg.cueUnits[positions[0]].map(unitInfo) : [],
      bucketHasCaptionTextItself: !!bucket?.has(captionText),
      scriptLinesStartingSimilarly: entry && head
        ? entry.lines.map((l, i) => [i, l]).filter(([, l]) => l.includes(head)).slice(0, 5)
        : [],
    } : null,
  };
}

export function getVttTranslation(text, key = currentLectureKey(), { panel = false, index } = {}) {
  const bucket = buckets.get(key);
  if (!bucket) return null;
  const entry = scriptEntry(key);
  const i = index ?? (entry && (panel ? entry.positions.get(text)?.[0] : resolveCaptionIndex(entry, text)));
  const us = i === undefined ? [] : entry.seg.cueUnits[i];
  if (us.length === 0) return bucket.get(text) || null;
  const parts = [];
  for (const u of us) {
    const tr = bucket.get(entry.seg.units[u]);
    if (!tr) return null;
    if (!panel || entry.seg.unitCues[u][0] === i) parts.push(tr);
  }
  return parts.join(' ');
}

export function clearVttStore() {
  processedUrls.clear();
  tracker.clear();
  clearTimeout(retryTimer);
  retryTimer = null;
  lastCaptionIndex = 0;
  emitProgress(null);
}
