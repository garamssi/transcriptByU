export const REVIEW_MILESTONES = [5, 10, 15];

export function normalizeReviewState(raw) {
  return {
    lectures: Array.isArray(raw?.lectures) ? raw.lectures : [],
    shown: Number.isInteger(raw?.shown) ? raw.shown : 0,
    answered: raw?.answered === true,
  };
}

export const isFinished = (state) => state.answered || state.shown >= REVIEW_MILESTONES.length;

export const shouldPrompt = (state) =>
  !isFinished(state) && state.lectures.length >= REVIEW_MILESTONES[state.shown];

export function recordLecture(state, lectureId) {
  if (!lectureId || isFinished(state) || shouldPrompt(state) || state.lectures.includes(lectureId)) return state;
  return { ...state, lectures: [...state.lectures, lectureId] };
}

export const markShown = (state) => ({ ...state, shown: state.shown + 1 });

export const markAnswered = (state) => (state.answered ? state : { ...state, answered: true });

export const REVIEW_URL = 'https://chromewebstore.google.com/detail/cijgikgpgjapgehkfeogenpegnppbama/reviews';
