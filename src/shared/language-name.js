export function languageName(targetCode, uiCode) {
  try {
    return new Intl.DisplayNames([uiCode], { type: 'language' }).of(targetCode) || targetCode;
  } catch {
    return targetCode;
  }
}
