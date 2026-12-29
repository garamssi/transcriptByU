import { initStylePreview } from './src/presentation/popup/style-preview.js';
import { initCacheDialog } from './src/presentation/popup/cache-dialog.js';
import { initErrorLogDialog } from './src/presentation/popup/error-log-dialog.js';
import { initSettingsController } from './src/presentation/popup/settings-controller.js';
import en from './locales/en.json' with { type: 'json' };
import ko from './locales/ko.json' with { type: 'json' };
import ja from './locales/ja.json' with { type: 'json' };
import { setCatalogs, setLocale, applyI18n } from './src/shared/i18n.js';
import { STORAGE_KEYS } from './src/domain/constants.js';
import { REVIEW_URL } from './src/domain/review-prompt.js';

const $ = (id) => document.getElementById(id);

document.addEventListener('DOMContentLoaded', async () => {
  setCatalogs({ en, ko, ja });
  const uiLangStored = await chrome.storage.local.get(STORAGE_KEYS.UI_LANG);
  setLocale(uiLangStored[STORAGE_KEYS.UI_LANG]);
  applyI18n(document);

  const updatePreview = initStylePreview({
    fontSizeSlider: $('styleFontSize'),
    fontColorPicker: $('styleFontColor'),
    bgEnabledCheck: $('bgEnabled'),
    bgOpacitySlider: $('styleBgOpacity'),
    bgColorPicker: $('styleBgColor'),
    preview: $('stylePreview'),
  });

  initCacheDialog({
    openCacheDialogBtn: $('openCacheDialog'),
    cacheDialogOverlay: $('cacheDialogOverlay'),
    closeCacheDialogBtn: $('closeCacheDialog'),
    cacheList: $('cacheList'),
    cacheBadge: $('cacheBadge'),
    cacheCount: $('cacheCount'),
    cacheSearch: $('cacheSearch'),
    cacheSelectAll: $('cacheSelectAll'),
    cacheDeleteSelected: $('cacheDeleteSelected'),
    cacheDeleteAll: $('cacheDeleteAll'),
  });

  initErrorLogDialog({
    openBtn: $('openLogDialog'),
    overlay: $('logDialogOverlay'),
    closeBtn: $('closeLogDialog'),
    list: $('logList'),
    badge: $('logBadge'),
    banner: $('logBanner'),
    summary: $('logSummary'),
    count: $('logCount'),
    copyBtn: $('logCopy'),
    copyText: $('logCopyText'),
    clearBtn: $('logClear'),
  });

  $('appVersion').textContent = `v${chrome.runtime.getManifest().version}`;
  $('reviewLink').addEventListener('click', () => {
    chrome.tabs.create({ url: REVIEW_URL });
  });

  await initSettingsController($, updatePreview);
});
