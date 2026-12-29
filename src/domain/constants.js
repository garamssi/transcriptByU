export const STORAGE_KEYS = {
  PROVIDER: 'provider',
  CLAUDE_API_KEY: 'claudeApiKey',
  GEMINI_API_KEY: 'geminiApiKey',
  CLAUDE_CODE_URL: 'claudeCodeUrl',
  API_KEY: 'apiKey',
  MODEL: 'model',
  CLAUDE_MODEL: 'claudeModel',
  GEMINI_MODEL: 'geminiModel',
  CLAUDE_CODE_MODEL: 'claudeCodeModel',
  ENABLED: 'enabled',
  TARGET_LANG: 'targetLang',
  DISPLAY_MODE: 'displayMode',
  STYLE_FONT_SIZE: 'styleFontSize',
  STYLE_FONT_COLOR: 'styleFontColor',
  STYLE_BG_COLOR: 'styleBgColor',
  STYLE_BG_ENABLED: 'styleBgEnabled',
  STYLE_BG_OPACITY: 'styleBgOpacity',
  STYLE_PANEL_COLOR: 'stylePanelColor',
  STYLE_PANEL_COLOR_ENABLED: 'stylePanelColorEnabled',
  STYLE_EXPANDED: 'styleExpanded',
  UI_LANG: 'uiLang',
  REVIEW: 'reviewPrompt',
  REVIEW_ANSWERED: 'reviewAnswered',
};

export const L2_PREFIX = 'lec_';
export const L1_MAX_SIZE = 50;

export const CHUNK_SIZE = 30;
export const FIRST_CHUNK_SIZE = 10;
export const REFERENCE_MAX_LINES = 80;
export const MAX_SCRIPT_CHARS = 150_000;

export const API_REQUEST_TIMEOUT_MS = 60_000;
export const MAX_INLINE_WAIT_MS = 20_000;
export const MIN_REQUEST_INTERVAL_MS = 1_000;
export const MAX_REQUEST_INTERVAL_MS = 8_000;
export const API_BLOCK_KEY = 'apiBlock';

export const ERROR_LOG_KEY = 'errorLog';
export const ERROR_LOG_SEEN_KEY = 'errorLogSeenAt';
export const ERROR_LOG_MAX = 10;
export const SLOW_REQUEST_MS = 10_000;

export const AUTO_RETRY_BASE_MS = 30_000;
export const AUTO_RETRY_MAX_DELAY_MS = 5 * 60_000;
export const AUTO_RETRY_MAX_ATTEMPTS = 6;
export const CLAUDE_CODE_TIMEOUT_MS = 300_000;

export const SELECTORS = {
  panel: '[data-purpose="transcript-panel"]',
  cueAll: 'p[data-purpose="transcript-cue"], p[data-purpose="transcript-cue-active"]',
  cueText: 'span[data-purpose="cue-text"]',
};

export const LECTURE_SELECTORS = {
  currentItem: 'li[aria-current="true"] span[data-purpose="item-title"]',
  sectionPanel: 'div[data-purpose^="section-panel-"]',
  sectionTitle: 'span.ud-accordion-panel-title',
};

export const CAPTION_SELECTOR = '[data-purpose="captions-cue-text"]';
export const ORIGINAL_CLASS = 'udemy-translator-original';

export const SETTLE_DELAY_MS = 1500;

export const STYLE_DEFAULTS = {
  fontSize: 14,
  fontColor: '#ffffff',
  bgColor: '#1e293b',
  bgOpacity: 80,
  bgEnabled: true,
  panelColor: '#1a1a1a',
  panelColorEnabled: false,
  displayMode: 'translation',
};

export const MODELS = {
  claude: [
    { value: 'claude-haiku-5-5', name: 'Haiku 5.5', tier: 'fastCheap' },
    { value: 'claude-sonnet-5-6', name: 'Sonnet 5.6', tier: 'balanced' },
    { value: 'claude-opus-5-6', name: 'Opus 5.6', tier: 'highQuality' },
  ],
  gemini: [
    { value: 'gemini-3.5-flash-lite', name: 'Flash-Lite 3.5', tier: 'fastCheap' },
    { value: 'gemini-3.8-flash', name: 'Flash 3.8', tier: 'recommended' },
  ],
  'claude-code': [
    { value: 'claude-sonnet-5-6', name: 'Sonnet 5.6', tier: 'fast' },
    { value: 'claude-opus-5-6', name: 'Opus 5.6', tier: 'highQuality' },
  ],
};

const REPLACED_MODELS = {
  'claude-sonnet-5-5': 'claude-sonnet-5-6',
  'claude-opus-5-5': 'claude-opus-5-6',
};

export function resolveModel(provider, saved) {
  const model = REPLACED_MODELS[saved] || saved;
  const models = MODELS[provider];
  return !models || models.some(m => m.value === model) ? model : models[0].value;
}

export const STYLE_CHANGE_KEYS = new Set([
  STORAGE_KEYS.STYLE_FONT_SIZE,
  STORAGE_KEYS.STYLE_FONT_COLOR,
  STORAGE_KEYS.STYLE_BG_COLOR,
  STORAGE_KEYS.STYLE_BG_ENABLED,
  STORAGE_KEYS.STYLE_BG_OPACITY,
  STORAGE_KEYS.STYLE_PANEL_COLOR,
  STORAGE_KEYS.STYLE_PANEL_COLOR_ENABLED,
  STORAGE_KEYS.DISPLAY_MODE,
  STORAGE_KEYS.ENABLED,
]);
