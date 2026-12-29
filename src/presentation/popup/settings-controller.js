import { STYLE_DEFAULTS, MODELS, resolveModel, STORAGE_KEYS } from '../../domain/constants.js';
import { checkClaudeCodeConnection } from '../../infrastructure/api/claude-code-client.js';
import { t, applyI18n, setLocale, getLocale } from '../../shared/i18n.js';
import { LANGUAGES, TARGET_CODES, UI_CODES, resolveCode } from '../../domain/languages.js';
import { getActiveBlocks, formatResumeTime } from './error-log-dialog.js';
import { sanitizeApiKey, hasInvalidKeyChars } from '../../domain/api-error.js';
import { setPreviewLang } from './style-preview.js';

export async function initSettingsController($, updatePreview) {
  const claudeApiKeyInput = $('claudeApiKey');
  const geminiApiKeyInput = $('geminiApiKey');
  const claudeCodeUrlInput = $('claudeCodeUrl');
  const claudePanel = $('claudePanel');
  const geminiPanel = $('geminiPanel');
  const claudeCodePanel = $('claudeCodePanel');
  const saveBtn = $('saveKey');
  const saveKeyText = $('saveKeyText');
  const saveStatus = $('saveStatus');
  const enableToggle = $('enableToggle');
  const enableLabel = $('enableLabel');
  const modelSelect = $('model');
  const targetLangSelect = $('targetLang');
  const displayModeSelect = $('displayMode');
  const statusDot = $('statusDot');
  const statusText = $('statusText');

  const fontSizeSlider = $('styleFontSize');
  const fontSizeValue = $('fontSizeValue');
  const fontColorPicker = $('styleFontColor');
  const fontColorHex = $('fontColorHex');
  const bgColorPicker = $('styleBgColor');
  const bgColorHex = $('bgColorHex');
  const bgEnabledCheck = $('bgEnabled');
  const bgOpacitySlider = $('styleBgOpacity');
  const bgOpacityValue = $('bgOpacityValue');
  const bgOpacityGroup = $('bgOpacityGroup');
  const panelColorPicker = $('stylePanelColor');
  const panelColorHex = $('panelColorHex');
  const panelColorEnabledCheck = $('panelColorEnabled');

  const styleToggle = $('styleToggle');
  const styleContent = $('styleContent');

  let currentProvider = 'claude';

  const stored = await chrome.storage.local.get([
    STORAGE_KEYS.PROVIDER, STORAGE_KEYS.CLAUDE_API_KEY, STORAGE_KEYS.GEMINI_API_KEY, STORAGE_KEYS.CLAUDE_CODE_URL, STORAGE_KEYS.API_KEY,
    STORAGE_KEYS.ENABLED, STORAGE_KEYS.MODEL,
    STORAGE_KEYS.CLAUDE_MODEL, STORAGE_KEYS.GEMINI_MODEL, STORAGE_KEYS.CLAUDE_CODE_MODEL,
    STORAGE_KEYS.TARGET_LANG, STORAGE_KEYS.DISPLAY_MODE,
    STORAGE_KEYS.STYLE_FONT_SIZE, STORAGE_KEYS.STYLE_FONT_COLOR, STORAGE_KEYS.STYLE_BG_COLOR,
    STORAGE_KEYS.STYLE_BG_ENABLED, STORAGE_KEYS.STYLE_BG_OPACITY, STORAGE_KEYS.STYLE_EXPANDED,
    STORAGE_KEYS.STYLE_PANEL_COLOR, STORAGE_KEYS.STYLE_PANEL_COLOR_ENABLED,
  ]);

  if (stored[STORAGE_KEYS.API_KEY] && !stored[STORAGE_KEYS.CLAUDE_API_KEY]) {
    stored[STORAGE_KEYS.CLAUDE_API_KEY] = stored[STORAGE_KEYS.API_KEY];
    await chrome.storage.local.set({ [STORAGE_KEYS.CLAUDE_API_KEY]: stored[STORAGE_KEYS.API_KEY] });
  }

  currentProvider = stored[STORAGE_KEYS.PROVIDER] || 'claude-code';
  if (stored[STORAGE_KEYS.CLAUDE_API_KEY]) claudeApiKeyInput.value = stored[STORAGE_KEYS.CLAUDE_API_KEY];
  if (stored[STORAGE_KEYS.GEMINI_API_KEY]) geminiApiKeyInput.value = stored[STORAGE_KEYS.GEMINI_API_KEY];
  claudeCodeUrlInput.value = stored[STORAGE_KEYS.CLAUDE_CODE_URL] || 'http://localhost:3456';
  enableToggle.checked = stored[STORAGE_KEYS.ENABLED] !== false;
  updateEnableLabel();
  targetLangSelect.innerHTML = TARGET_CODES.map(c => `<option value="${c}">${LANGUAGES[c].endonym}</option>`).join('');
  const targetCode = resolveCode(stored[STORAGE_KEYS.TARGET_LANG]);
  targetLangSelect.value = targetCode;
  setPreviewLang($('stylePreview'), targetCode);
  if (stored[STORAGE_KEYS.TARGET_LANG] !== targetCode) {
    await chrome.storage.local.set({ [STORAGE_KEYS.TARGET_LANG]: targetCode });
  }
  if (stored[STORAGE_KEYS.DISPLAY_MODE]) displayModeSelect.value = stored[STORAGE_KEYS.DISPLAY_MODE];

  const savedModelForProvider = getProviderModelKey(currentProvider);
  switchProvider(currentProvider, stored[savedModelForProvider] || stored[STORAGE_KEYS.MODEL]);
  await saveProviderModel();

  const fontSize = stored[STORAGE_KEYS.STYLE_FONT_SIZE] ?? STYLE_DEFAULTS.fontSize;
  const fontColor = stored[STORAGE_KEYS.STYLE_FONT_COLOR] ?? STYLE_DEFAULTS.fontColor;
  const bgColor = stored[STORAGE_KEYS.STYLE_BG_COLOR] ?? STYLE_DEFAULTS.bgColor;
  const bgEnabled = stored[STORAGE_KEYS.STYLE_BG_ENABLED] ?? STYLE_DEFAULTS.bgEnabled;
  const bgOpacity = stored[STORAGE_KEYS.STYLE_BG_OPACITY] ?? STYLE_DEFAULTS.bgOpacity;
  const panelColor = stored[STORAGE_KEYS.STYLE_PANEL_COLOR] ?? STYLE_DEFAULTS.panelColor;
  const panelColorEnabled = stored[STORAGE_KEYS.STYLE_PANEL_COLOR_ENABLED] ?? STYLE_DEFAULTS.panelColorEnabled;

  fontSizeSlider.value = fontSize;
  fontSizeValue.textContent = `${fontSize}px`;
  fontColorPicker.value = fontColor;
  fontColorHex.textContent = fontColor;
  bgColorPicker.value = bgColor;
  bgEnabledCheck.checked = bgEnabled;
  bgOpacitySlider.value = bgOpacity;
  bgOpacityValue.textContent = `${bgOpacity}%`;
  panelColorPicker.value = panelColor;
  panelColorEnabledCheck.checked = panelColorEnabled;
  updatePanelColorHex();
  updateBgVisibility();
  updatePreview();

  if (stored[STORAGE_KEYS.STYLE_EXPANDED]) {
    styleToggle.setAttribute('aria-expanded', 'true');
    styleContent.classList.add('open');
  } else {
    styleToggle.setAttribute('aria-expanded', 'false');
  }

  updateStatus();

  const lectureInfo = $('lectureInfo');
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (isUdemyCourseTab(tab)) {
      chrome.tabs.sendMessage(tab.id, { type: 'GET_LECTURE_INFO' }, (res) => {
        if (chrome.runtime.lastError || !res) return;
        const parts = [];
        if (res.section) parts.push(res.section);
        if (res.lecture) parts.push(res.lecture);
        if (parts.length > 0) {
          lectureInfo.textContent = parts.join(' › ');
          lectureInfo.title = parts.join(' › ');
        }
      });
    }
  } catch (_) {}

  function getProviderModelKey(provider) {
    const keys = { claude: STORAGE_KEYS.CLAUDE_MODEL, gemini: STORAGE_KEYS.GEMINI_MODEL, 'claude-code': STORAGE_KEYS.CLAUDE_CODE_MODEL };
    return keys[provider];
  }

  async function saveProviderModel() {
    await chrome.storage.local.set({
      [STORAGE_KEYS.PROVIDER]: currentProvider,
      [getProviderModelKey(currentProvider)]: modelSelect.value,
    });
  }

  function switchProvider(provider, savedModel) {
    currentProvider = provider;

    document.querySelectorAll('.provider-tab').forEach(tab => {
      tab.classList.toggle('active', tab.dataset.provider === provider);
    });

    claudePanel.classList.toggle('hidden', provider !== 'claude');
    geminiPanel.classList.toggle('hidden', provider !== 'gemini');
    claudeCodePanel.classList.toggle('hidden', provider !== 'claude-code');

    const models = MODELS[provider];
    modelSelect.innerHTML = models.map(m =>
      `<option value="${m.value}">${m.name} (${t('model.tier.' + m.tier)})</option>`
    ).join('');

    if (savedModel) {
      modelSelect.value = resolveModel(provider, savedModel);
      if (modelSelect.value !== savedModel) saveProviderModel();
    }
  }

  document.querySelectorAll('.provider-tab').forEach(tab => {
    tab.addEventListener('click', async () => {
      const provider = tab.dataset.provider;
      if (provider === currentProvider) return;
      const prevModelKey = getProviderModelKey(provider);
      const prevStored = await chrome.storage.local.get(prevModelKey);
      switchProvider(provider, prevStored[prevModelKey]);
      await saveProviderModel();
      updateStatus();
    });
  });

  styleToggle.addEventListener('click', (e) => {
    e.preventDefault();
    const isOpen = styleContent.classList.toggle('open');
    styleToggle.setAttribute('aria-expanded', String(isOpen));
    chrome.storage.local.set({ [STORAGE_KEYS.STYLE_EXPANDED]: isOpen });
  });

  saveBtn.addEventListener('click', async () => {
    if (currentProvider === 'claude-code') {
      const url = claudeCodeUrlInput.value.trim() || 'http://localhost:3456';
      await chrome.storage.local.set({ [STORAGE_KEYS.CLAUDE_CODE_URL]: url });
    } else {
      const keyInput = currentProvider === 'claude' ? claudeApiKeyInput : geminiApiKeyInput;
      const key = sanitizeApiKey(keyInput.value);
      if (hasInvalidKeyChars(key)) {
        saveStatus.textContent = t('popup.invalidKey');
        setTimeout(() => { saveStatus.textContent = ''; }, 3000);
        return;
      }
      keyInput.value = key;

      const storageKey = currentProvider === 'claude' ? STORAGE_KEYS.CLAUDE_API_KEY : STORAGE_KEYS.GEMINI_API_KEY;
      if (key) {
        await chrome.storage.local.set({ [storageKey]: key });
      } else {
        const legacy = currentProvider === 'claude' ? [STORAGE_KEYS.API_KEY] : [];
        await chrome.storage.local.remove([storageKey, ...legacy]);
      }
    }

    saveKeyText.textContent = '';
    saveStatus.textContent = t('popup.saved');
    updateStatus();
    setTimeout(() => {
      saveKeyText.textContent = t('popup.save');
      saveStatus.textContent = '';
    }, 2000);
  });

  document.querySelectorAll('.toggle-vis-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.target;
      const input = $(targetId);
      if (input) input.type = input.type === 'password' ? 'text' : 'password';
    });
  });

  enableToggle.addEventListener('change', async () => {
    await chrome.storage.local.set({ [STORAGE_KEYS.ENABLED]: enableToggle.checked });
    updateEnableLabel();
  });

  modelSelect.addEventListener('change', async () => {
    await saveProviderModel();
  });

  targetLangSelect.addEventListener('change', async () => {
    setPreviewLang($('stylePreview'), targetLangSelect.value);
    await chrome.storage.local.set({ [STORAGE_KEYS.TARGET_LANG]: targetLangSelect.value });
  });

  displayModeSelect.addEventListener('change', async () => {
    await chrome.storage.local.set({ [STORAGE_KEYS.DISPLAY_MODE]: displayModeSelect.value });
  });

  const uiLangSelect = $('uiLang');
  uiLangSelect.innerHTML = UI_CODES.map(c => `<option value="${c}">${LANGUAGES[c].endonym}</option>`).join('');
  uiLangSelect.value = getLocale();
  uiLangSelect.addEventListener('change', async () => {
    setLocale(uiLangSelect.value);
    await chrome.storage.local.set({ [STORAGE_KEYS.UI_LANG]: uiLangSelect.value });
    applyI18n(document);
    switchProvider(currentProvider, modelSelect.value);
    updateStatus();
    updateBgVisibility();
    updatePanelColorHex();
    updateEnableLabel();
  });

  fontSizeSlider.addEventListener('input', async () => {
    const val = parseInt(fontSizeSlider.value);
    fontSizeValue.textContent = `${val}px`;
    await chrome.storage.local.set({ [STORAGE_KEYS.STYLE_FONT_SIZE]: val });
    updatePreview();
  });

  fontColorPicker.addEventListener('input', async () => {
    const val = fontColorPicker.value;
    fontColorHex.textContent = val;
    await chrome.storage.local.set({ [STORAGE_KEYS.STYLE_FONT_COLOR]: val });
    updatePreview();
  });

  bgColorPicker.addEventListener('input', async () => {
    const val = bgColorPicker.value;
    await chrome.storage.local.set({ [STORAGE_KEYS.STYLE_BG_COLOR]: val });
    updateBgVisibility();
    updatePreview();
  });

  bgEnabledCheck.addEventListener('change', async () => {
    await chrome.storage.local.set({ [STORAGE_KEYS.STYLE_BG_ENABLED]: bgEnabledCheck.checked });
    updateBgVisibility();
    updatePreview();
  });

  bgOpacitySlider.addEventListener('input', async () => {
    const val = parseInt(bgOpacitySlider.value);
    bgOpacityValue.textContent = `${val}%`;
    await chrome.storage.local.set({ [STORAGE_KEYS.STYLE_BG_OPACITY]: val });
    updatePreview();
  });

  panelColorPicker.addEventListener('input', async () => {
    await chrome.storage.local.set({ [STORAGE_KEYS.STYLE_PANEL_COLOR]: panelColorPicker.value });
    updatePanelColorHex();
  });

  panelColorEnabledCheck.addEventListener('change', async () => {
    await chrome.storage.local.set({ [STORAGE_KEYS.STYLE_PANEL_COLOR_ENABLED]: panelColorEnabledCheck.checked });
    updatePanelColorHex();
  });

  const retranslateBtn = $('retranslateBtn');
  const retranslateText = $('retranslateText');

  retranslateBtn.addEventListener('click', async () => {
    retranslateBtn.disabled = true;

    const block = (await getActiveBlocks()).find(b => b.provider === currentProvider && b.model === modelSelect.value);
    if (block) {
      retranslateText.textContent = t('popup.retranslateBlocked', { time: formatResumeTime(block.until) });
      setTimeout(() => {
        retranslateBtn.disabled = false;
        retranslateText.textContent = t('popup.retranslate');
      }, 3500);
      return;
    }

    retranslateText.textContent = t('popup.retranslating');
    retranslateBtn.classList.add('btn-loading');

    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (isUdemyCourseTab(tab)) {
        const res = await chrome.tabs.sendMessage(tab.id, { type: 'RETRANSLATE_ALL' });
        const count = res?.count || 0;
        const failed = res?.failed || 0;
        if (count === 0 && (failed > 0 || res?.error)) {
          const reasonKey = `log.code.${res?.error || 'UNKNOWN'}`;
          const reason = t(reasonKey);
          retranslateText.textContent = t('popup.retranslateFailed', { reason: reason === reasonKey ? res.error : reason });
        } else if (failed > 0) {
          retranslateText.textContent = t('popup.retranslatePartial', { count, failed });
        } else {
          retranslateText.textContent = t('popup.retranslateDone', { count });
        }
      } else {
        retranslateText.textContent = t('popup.openUdemy');
      }
    } catch (_) {
      retranslateText.textContent = t('popup.openUdemy');
    }

    setTimeout(() => {
      retranslateBtn.disabled = false;
      retranslateBtn.classList.remove('btn-loading');
      retranslateText.textContent = t('popup.retranslate');
    }, 2500);
  });

  function updateEnableLabel() {
    enableLabel.textContent = t(enableToggle.checked ? 'popup.enableOn' : 'popup.enableOff');
  }

  function updateBgVisibility() {
    const on = bgEnabledCheck.checked;
    bgColorHex.textContent = on ? bgColorPicker.value : t('style.none');
    bgOpacityGroup.style.display = on ? '' : 'none';
  }

  function updatePanelColorHex() {
    panelColorHex.textContent = panelColorEnabledCheck.checked
      ? panelColorPicker.value
      : t('style.udemyDefault');
  }

  async function updateStatus() {
    const providerNames = { claude: 'Claude', gemini: 'Gemini', 'claude-code': 'Claude Code' };
    const providerName = providerNames[currentProvider] || currentProvider;

    if (currentProvider === 'claude-code') {
      statusDot.className = 'status-dot';
      statusText.textContent = t('popup.statusChecking', { provider: providerName });

      const ccUrl = claudeCodeUrlInput.value.trim() || 'http://localhost:3456';
      const connected = await checkClaudeCodeConnection(ccUrl);

      if (connected) {
        statusDot.className = 'status-dot connected';
        statusText.textContent = t('popup.statusReady', { provider: providerName });
      } else {
        statusDot.className = 'status-dot error';
        statusText.textContent = t('popup.statusNotRunning', { provider: providerName });
      }
    } else {
      const keyInput = currentProvider === 'claude' ? claudeApiKeyInput : geminiApiKeyInput;
      const hasKey = keyInput.value.trim().length > 0;
      if (!hasKey) {
        statusDot.className = 'status-dot error';
        statusText.textContent = t('popup.statusNeedKey', { provider: providerName });
      } else {
        statusDot.className = 'status-dot connected';
        statusText.textContent = t('popup.statusReady', { provider: providerName });
      }
    }
  }

  function isUdemyCourseTab(tab) {
    return tab?.url?.startsWith('https://www.udemy.com/course/');
  }
}
