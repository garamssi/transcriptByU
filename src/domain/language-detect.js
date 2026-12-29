import { scriptOf, isDistinctiveScript } from './languages.js';

const RE_HANGUL = /\p{Script=Hangul}/u;
const RE_KANA = /\p{Script=Hiragana}|\p{Script=Katakana}/u;
const RE_HAN = /\p{Script=Han}/u;
const RE_LATIN = /[A-Za-z]/;

export function dominantScript(text) {
  let hangul = 0, kana = 0, han = 0, latin = 0, total = 0;
  for (const ch of text) {
    if (RE_HANGUL.test(ch)) { hangul++; total++; }
    else if (RE_KANA.test(ch)) { kana++; total++; }
    else if (RE_HAN.test(ch)) { han++; total++; }
    else if (RE_LATIN.test(ch)) { latin++; total++; }
  }

  if (total === 0) return 'none';
  if (kana > 0) return 'japanese';
  if (hangul / total >= 0.5) return 'hangul';
  if (han / total >= 0.5) return 'chinese';
  if (latin / total >= 0.5) return 'latin';
  return 'mixed';
}

export function isAlreadyTargetLanguage(text, targetCode, sourceCode) {
  if (!text) return false;
  if (sourceCode && sourceCode === targetCode) return true;
  const expected = scriptOf(targetCode);
  if (!expected || !isDistinctiveScript(expected)) return false;
  return dominantScript(text) === expected;
}
