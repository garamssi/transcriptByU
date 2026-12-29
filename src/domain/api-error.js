export const ERROR_CODES = Object.freeze({
  RATE_LIMIT: 'RATE_LIMIT',
  QUOTA_DAILY: 'QUOTA_DAILY',
  AUTH: 'AUTH',
  BAD_REQUEST: 'BAD_REQUEST',
  SERVER: 'SERVER',
  TIMEOUT: 'TIMEOUT',
  NETWORK: 'NETWORK',
  EMPTY_RESPONSE: 'EMPTY_RESPONSE',
  BLOCKED: 'BLOCKED',
  MAX_TOKENS: 'MAX_TOKENS',
  PARSE_ERROR: 'PARSE_ERROR',
  NOT_RUNNING: 'NOT_RUNNING',
  DISCONNECTED: 'DISCONNECTED',
  UNKNOWN: 'UNKNOWN',
});

const C = ERROR_CODES;

export function sanitizeApiKey(key) {
  return (key || '').replace(/[\s​-‍⁠﻿]/g, '');
}

export const hasInvalidKeyChars = (key) => /[^!-~]/.test(key || '');

export function fetchErrorCode(e) {
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return C.TIMEOUT;
  if (/ISO-8859-1/i.test(e?.message || '')) return C.AUTH;
  return C.NETWORK;
}

const FATAL = new Set([C.QUOTA_DAILY, C.AUTH, C.BAD_REQUEST, C.NOT_RUNNING, C.RATE_LIMIT]);
const TRANSIENT = new Set([
  C.RATE_LIMIT, C.SERVER, C.TIMEOUT, C.NETWORK, C.EMPTY_RESPONSE,
  C.PARSE_ERROR, C.MAX_TOKENS, C.DISCONNECTED, C.UNKNOWN,
]);

export class ApiError extends Error {
  constructor(code, { status, retryAfterMs, detail } = {}) {
    super(code);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.detail = detail;
  }
}

export const isFatalCode = (code) => FATAL.has(code);
export const isTransientCode = (code) => TRANSIENT.has(code);

export function toApiError(err) {
  if (err instanceof ApiError) return err;
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError' || (err instanceof TypeError && /fetch|network/i.test(err.message))) {
    return new ApiError(fetchErrorCode(err), { detail: err.message });
  }
  return new ApiError(C.UNKNOWN, { detail: err?.message || String(err) });
}

export function parseDurationMs(value) {
  if (typeof value !== 'string') return undefined;
  const m = value.trim().match(/^(\d+(?:\.\d+)?)s$/);
  return m ? Math.round(parseFloat(m[1]) * 1000) : undefined;
}

export function parseRetryAfterHeader(value, now = Date.now()) {
  if (!value) return undefined;
  const sec = Number(value);
  if (Number.isFinite(sec)) return Math.max(0, Math.round(sec * 1000));
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}

export function nextPacificMidnight(now = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', hourCycle: 'h23',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(now));
  const get = (type) => Number(parts.find(p => p.type === type)?.value || 0);
  const elapsedMs = ((get('hour') % 24) * 3600 + get('minute') * 60 + get('second')) * 1000 + (now % 1000);
  return now - elapsedMs + 24 * 3600 * 1000;
}

export function redactSecrets(text) {
  if (!text) return '';
  return String(text)
    .replace(/([?&]key=)[^&\s"']+/gi, '$1***')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}/g, 'AIza***')
    .replace(/\bsk-ant-[0-9A-Za-z_-]+/g, 'sk-ant-***');
}

function safeJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

export function classifyGeminiHttpError(status, bodyText, now = Date.now()) {
  const body = safeJson(bodyText);
  const err = body?.error || {};
  const details = Array.isArray(err.details) ? err.details : [];
  const detail = redactSecrets(err.message || bodyText || '').slice(0, 500);

  if (status === 429) {
    const violations = details
      .filter(d => String(d['@type'] || '').endsWith('QuotaFailure'))
      .flatMap(d => d.violations || []);
    const perDay = violations.some(v => /PerDay/i.test(v.quotaId || '') || /per.?day/i.test(v.quotaMetric || ''));
    if (perDay) {
      return new ApiError(C.QUOTA_DAILY, { status, retryAfterMs: nextPacificMidnight(now) - now, detail });
    }
    const retryInfo = details.find(d => String(d['@type'] || '').endsWith('RetryInfo'));
    return new ApiError(C.RATE_LIMIT, { status, retryAfterMs: parseDurationMs(retryInfo?.retryDelay), detail });
  }

  const reasons = details.map(d => d.reason).filter(Boolean);
  if (status === 401 || status === 403 || reasons.includes('API_KEY_INVALID')) {
    return new ApiError(C.AUTH, { status, detail });
  }
  if (status === 408) return new ApiError(C.TIMEOUT, { status, detail });
  if (status >= 500) return new ApiError(C.SERVER, { status, detail });
  if (status >= 400) return new ApiError(C.BAD_REQUEST, { status, detail });
  return new ApiError(C.UNKNOWN, { status, detail });
}

export function extractGeminiText(data) {
  const blockReason = data?.promptFeedback?.blockReason;
  const candidate = data?.candidates?.[0];
  if (!candidate) {
    throw new ApiError(blockReason ? C.BLOCKED : C.EMPTY_RESPONSE, { detail: blockReason || 'no candidates' });
  }
  const parts = candidate.content?.parts || [];
  const text = parts.filter(p => typeof p.text === 'string' && !p.thought).map(p => p.text).join('').trim();
  const reason = candidate.finishReason;
  if (text && reason !== 'MAX_TOKENS') return text;
  if (reason === 'MAX_TOKENS') throw new ApiError(C.MAX_TOKENS, { detail: `finishReason=${reason}` });
  if (['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII'].includes(reason)) {
    throw new ApiError(C.BLOCKED, { detail: `finishReason=${reason}` });
  }
  throw new ApiError(C.EMPTY_RESPONSE, { detail: `finishReason=${reason || 'none'}` });
}

export function classifyClaudeHttpError(status, bodyText, retryAfter, now = Date.now()) {
  const body = safeJson(bodyText);
  const detail = redactSecrets(body?.error?.message || bodyText || '').slice(0, 500);
  const retryAfterMs = parseRetryAfterHeader(retryAfter, now);
  if (status === 429) return new ApiError(C.RATE_LIMIT, { status, retryAfterMs, detail });
  if (status === 401 || status === 403) return new ApiError(C.AUTH, { status, detail });
  if (status === 408) return new ApiError(C.TIMEOUT, { status, detail });
  if (status >= 500) return new ApiError(C.SERVER, { status, retryAfterMs, detail });
  if (status >= 400) return new ApiError(C.BAD_REQUEST, { status, detail });
  return new ApiError(C.UNKNOWN, { status, detail });
}

export function classifyClaudeCodeHttpError(status, detail) {
  if (/oauth|expired|log ?in|unauthorized|authenticat|invalid api key/i.test(detail || '')) {
    return new ApiError(C.AUTH, { status, detail });
  }
  return new ApiError(status >= 500 ? C.SERVER : C.BAD_REQUEST, { status, detail });
}

export function extractClaudeText(data) {
  const text = (data?.content || [])
    .filter(b => b.type === 'text' && typeof b.text === 'string')
    .map(b => b.text).join('').trim();
  if (data?.stop_reason === 'max_tokens') throw new ApiError(C.MAX_TOKENS, { detail: 'stop_reason=max_tokens' });
  if (text) return text;
  if (data?.stop_reason === 'refusal') throw new ApiError(C.BLOCKED, { detail: 'stop_reason=refusal' });
  throw new ApiError(C.EMPTY_RESPONSE, { detail: `stop_reason=${data?.stop_reason || 'none'}` });
}
