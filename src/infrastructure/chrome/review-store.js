import { STORAGE_KEYS } from '../../domain/constants.js';
import { normalizeReviewState } from '../../domain/review-prompt.js';

export async function getReviewState() {
  const s = await chrome.storage.local.get([STORAGE_KEYS.REVIEW, STORAGE_KEYS.REVIEW_ANSWERED]);
  return normalizeReviewState({ ...s[STORAGE_KEYS.REVIEW], answered: s[STORAGE_KEYS.REVIEW_ANSWERED] });
}

export function saveReviewState({ lectures, shown, answered }) {
  return chrome.storage.local.set({
    [STORAGE_KEYS.REVIEW]: { lectures, shown },
    ...(answered && { [STORAGE_KEYS.REVIEW_ANSWERED]: true }),
  });
}
