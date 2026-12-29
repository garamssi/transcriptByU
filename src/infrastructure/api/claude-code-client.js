import { ApiError, ERROR_CODES, redactSecrets, classifyClaudeCodeHttpError } from '../../domain/api-error.js';
import { CLAUDE_CODE_TIMEOUT_MS } from '../../domain/constants.js';

export async function callClaudeCode(systemPrompt, userText, baseUrl, model) {
  const url = `${baseUrl.replace(/\/+$/, '')}/translate`;

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ systemPrompt, userText, model }),
      signal: AbortSignal.timeout(CLAUDE_CODE_TIMEOUT_MS),
    });
  } catch (e) {
    const detail = `POST ${url} — ${e?.name || 'Error'}: ${e?.message || e}`;
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') {
      throw new ApiError(ERROR_CODES.TIMEOUT, { detail });
    }
    throw new ApiError(ERROR_CODES.NOT_RUNNING, { detail });
  }

  if (!response.ok) {
    const body = redactSecrets(await response.text());
    const err = classifyClaudeCodeHttpError(response.status, body);
    err.detail = `POST ${url} — ${body}`.slice(0, 500);
    throw err;
  }

  const data = await response.json();
  const text = typeof data?.result === 'string' ? data.result.trim() : '';
  if (!text) throw new ApiError(ERROR_CODES.EMPTY_RESPONSE, { detail: 'empty result' });
  return text;
}

export async function checkClaudeCodeConnection(baseUrl) {
  try {
    const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/health`, {
      signal: AbortSignal.timeout(3000),
    });
    return response.ok;
  } catch {
    return false;
  }
}
