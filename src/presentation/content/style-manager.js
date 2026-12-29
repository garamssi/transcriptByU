import { SELECTORS, CAPTION_SELECTOR, ORIGINAL_CLASS, STORAGE_KEYS } from '../../domain/constants.js';
import { hexToRgba } from '../../shared/utils.js';

export const currentStyle = {
  fontSize: 14,
  fontColor: '#ffffff',
  bgColor: '#1e293b',
  bgOpacity: 80,
  bgEnabled: true,
  panelColor: '#1a1a1a',
  panelColorEnabled: false,
  displayMode: 'translation'
};

export async function loadStyle() {
  const stored = await chrome.storage.local.get([
    STORAGE_KEYS.STYLE_FONT_SIZE, STORAGE_KEYS.STYLE_FONT_COLOR,
    STORAGE_KEYS.STYLE_BG_COLOR, STORAGE_KEYS.STYLE_BG_ENABLED,
    STORAGE_KEYS.STYLE_BG_OPACITY, STORAGE_KEYS.DISPLAY_MODE,
    STORAGE_KEYS.STYLE_PANEL_COLOR, STORAGE_KEYS.STYLE_PANEL_COLOR_ENABLED,
  ]);
  currentStyle.fontSize = stored[STORAGE_KEYS.STYLE_FONT_SIZE] ?? 14;
  currentStyle.fontColor = stored[STORAGE_KEYS.STYLE_FONT_COLOR] ?? '#ffffff';
  currentStyle.bgColor = stored[STORAGE_KEYS.STYLE_BG_COLOR] ?? '#1e293b';
  currentStyle.bgOpacity = stored[STORAGE_KEYS.STYLE_BG_OPACITY] ?? 80;
  currentStyle.bgEnabled = stored[STORAGE_KEYS.STYLE_BG_ENABLED] ?? true;
  currentStyle.panelColor = stored[STORAGE_KEYS.STYLE_PANEL_COLOR] ?? '#1a1a1a';
  currentStyle.panelColorEnabled = stored[STORAGE_KEYS.STYLE_PANEL_COLOR_ENABLED] ?? false;
  currentStyle.displayMode = stored[STORAGE_KEYS.DISPLAY_MODE] ?? 'translation';
}

const OVERLAY_FONTS = [
  [400, 'Pretendard-Regular.woff2'],
  [500, 'Pretendard-Medium.woff2'],
  [600, 'Pretendard-SemiBold.woff2'],
  [700, 'Pretendard-Bold.woff2'],
];

function buildFontFaces() {
  if (typeof chrome === 'undefined' || !chrome.runtime?.getURL) return '';
  return OVERLAY_FONTS.map(([w, file]) =>
    `@font-face{font-family:"Pretendard";font-weight:${w};font-display:swap;` +
    `src:url("${chrome.runtime.getURL('fonts/' + file)}") format("woff2");}`
  ).join('\n');
}

export function updateDynamicStyles() {
  let styleEl = document.getElementById('udemy-translator-dynamic-style');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'udemy-translator-dynamic-style';
    document.head.appendChild(styleEl);
  }

  const bgCaption = currentStyle.bgEnabled
    ? `background-color: ${hexToRgba(currentStyle.bgColor, currentStyle.bgOpacity)} !important;`
    : '';

  styleEl.textContent = `
    ${buildFontFaces()}
    ${SELECTORS.cueText}[data-original] {
      ${currentStyle.panelColorEnabled ? `color: ${currentStyle.panelColor} !important;` : ''}
    }
    ${CAPTION_SELECTOR} {
      font-family: "Pretendard", system-ui, -apple-system, sans-serif !important;
      font-size: ${currentStyle.fontSize * 1.5}px !important;
      font-weight: 600 !important;
      color: ${currentStyle.fontColor} !important;
      opacity: 1 !important;
      padding: 7px 18px !important;
      border-radius: 6px !important;
      border-left: 3px solid #B26BFF !important;
      ${bgCaption}
    }
    .${ORIGINAL_CLASS} {
      font-size: 14px !important;
      color: #999 !important;
      display: block;
      margin-top: 2px;
    }
    .${ORIGINAL_CLASS}.loading {
      color: #999 !important;
      font-style: italic;
    }
    .${ORIGINAL_CLASS}.error {
      color: #e74c3c !important;
    }
    .caption-original {
      font-family: "Pretendard", system-ui, -apple-system, sans-serif !important;
      display: inline-block;
      font-size: ${Math.round(currentStyle.fontSize * 1.3)}px !important;
      font-weight: 400 !important;
      color: rgba(255, 255, 255, 0.72) !important;
      background: rgba(0, 0, 0, 0.72) !important;
      padding: 5px 14px !important;
      border-radius: 6px !important;
      margin-top: 8px;
    }
  `;
}
