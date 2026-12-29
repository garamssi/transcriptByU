import { LRUCache } from './src/infrastructure/cache/lru-cache.js';
import { l2Get, l2Set, l2Delete } from './src/infrastructure/cache/storage-cache.js';
import { callApi } from './src/infrastructure/api/api-client.js';
import { getProviderConfig, getSettings } from './src/infrastructure/chrome/storage-adapter.js';
import { appendErrorLog } from './src/infrastructure/chrome/error-log.js';
import { TranslationService } from './src/application/translation-service.js';
import { CacheService } from './src/application/cache-service.js';
import { RequestScheduler } from './src/application/request-scheduler.js';
import { API_BLOCK_KEY, STORAGE_KEYS } from './src/domain/constants.js';

const sessionBlockStore = {
  async get(key) {
    const s = await chrome.storage.session.get(API_BLOCK_KEY);
    return s[API_BLOCK_KEY]?.[key] || null;
  },
  async set(key, value) {
    const s = await chrome.storage.session.get(API_BLOCK_KEY);
    await chrome.storage.session.set({ [API_BLOCK_KEY]: { ...(s[API_BLOCK_KEY] || {}), [key]: value } });
  },
  async clear() {
    await chrome.storage.session.remove(API_BLOCK_KEY);
  },
};

const l1Cache = new LRUCache();

const scheduler = new RequestScheduler({
  blockStore: sessionBlockStore,
  keepAlive: () => { chrome.runtime.getPlatformInfo().catch(() => {}); },
});

const scheduledCallApi = (systemPrompt, userText, provider, apiKey, model, maxTokens, hooks) =>
  scheduler.run({ provider, model }, () => callApi(systemPrompt, userText, provider, apiKey, model, maxTokens), hooks);

const translationService = new TranslationService({
  l1Cache,
  l2Cache: { l2Get, l2Set, l2Delete },
  callApi: scheduledCallApi,
  getProviderConfig,
  getSettings,
  logError: appendErrorLog,
});

const RESET_SCHEDULER_KEYS = [
  STORAGE_KEYS.PROVIDER, STORAGE_KEYS.GEMINI_API_KEY, STORAGE_KEYS.CLAUDE_API_KEY, STORAGE_KEYS.CLAUDE_CODE_URL,
];
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && RESET_SCHEDULER_KEYS.some(k => k in changes)) {
    scheduler.reset().catch(() => {});
  }
});

const cacheService = new CacheService(l1Cache);

(async () => {
  const all = await chrome.storage.local.get(null);
  const oldKeys = Object.keys(all).filter(k => k.startsWith('cache_'));
  if (oldKeys.length > 0) {
    await chrome.storage.local.remove(oldKeys);
  }
})();

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'TRANSLATE_BATCH') {
    const tabId = sender.tab?.id;
    const onPartial = tabId != null && message.requestId
      ? (translations) => chrome.tabs.sendMessage(tabId, { type: 'TRANSLATE_PARTIAL', requestId: message.requestId, translations },
        { frameId: sender.frameId }).catch(() => {})
      : undefined;
    translationService.translateBatch(message, onPartial).then(sendResponse);
    return true;
  }

  if (message.type === 'CLEAR_LECTURE_CACHE') {
    translationService.clearLectureCache(message).then(() => sendResponse({ success: true }));
    return true;
  }

  if (message.type === 'CLEAR_CACHE') {
    cacheService.clearAll().then(() => sendResponse({ success: true }));
    return true;
  }

  if (message.type === 'GET_CACHE_LIST') {
    cacheService.getList().then(sendResponse);
    return true;
  }

  if (message.type === 'DELETE_CACHE_ITEMS') {
    cacheService.deleteItems(message.keys || []).then(() => sendResponse({ success: true }));
    return true;
  }

  if (message.type === 'PING') {
    sendResponse({ pong: true });
    return false;
  }
});
