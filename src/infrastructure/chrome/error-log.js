import { ERROR_LOG_KEY, ERROR_LOG_SEEN_KEY, ERROR_LOG_MAX } from '../../domain/constants.js';
import { redactSecrets } from '../../domain/api-error.js';

let writeChain = Promise.resolve();

const MERGE_WINDOW_MS = 10 * 60_000;
const signature = e => [e.level, e.code, e.provider, e.model, e.course, e.section, e.lecture, e.status].join('');

export function appendErrorLog(entry) {
  const record = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    ts: Date.now(),
    ...entry,
    message: redactSecrets(entry.message || '').slice(0, 400),
  };
  writeChain = writeChain.then(async () => {
    const stored = await chrome.storage.local.get(ERROR_LOG_KEY);
    const list = Array.isArray(stored[ERROR_LOG_KEY]) ? stored[ERROR_LOG_KEY] : [];
    const sig = signature(record);
    const dup = list.findIndex(e => signature(e) === sig && record.ts - (e.firstTs || e.ts) < MERGE_WINDOW_MS);
    if (dup !== -1) {
      const prev = list.splice(dup, 1)[0];
      list.unshift({ ...record, id: prev.id, firstTs: prev.firstTs || prev.ts, count: (prev.count || 1) + 1 });
    } else {
      list.unshift(record);
    }
    await chrome.storage.local.set({ [ERROR_LOG_KEY]: list.slice(0, ERROR_LOG_MAX) });
  }).catch(err => console.warn('[UdemyTranslator] error log write failed:', err?.message || err));
  return writeChain;
}

export async function getErrorLog() {
  const stored = await chrome.storage.local.get([ERROR_LOG_KEY, ERROR_LOG_SEEN_KEY]);
  return {
    entries: Array.isArray(stored[ERROR_LOG_KEY]) ? stored[ERROR_LOG_KEY] : [],
    seenAt: stored[ERROR_LOG_SEEN_KEY] || 0,
  };
}

export async function markErrorLogSeen() {
  await chrome.storage.local.set({ [ERROR_LOG_SEEN_KEY]: Date.now() });
}

export async function clearErrorLog() {
  await chrome.storage.local.remove(ERROR_LOG_KEY);
}
