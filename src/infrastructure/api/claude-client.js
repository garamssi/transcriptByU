import { ApiError, fetchErrorCode, classifyClaudeHttpError, extractClaudeText } from '../../domain/api-error.js';
import { API_REQUEST_TIMEOUT_MS } from '../../domain/constants.js';

export async function callClaude(systemPrompt, userText, apiKey, model, maxTokens) {
  let response;
  try {
    response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        system: [{ type: 'text', text: systemPrompt, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: userText }],
        output_config: { effort: 'low' },
      }),
      signal: AbortSignal.timeout(API_REQUEST_TIMEOUT_MS),
    });
  } catch (e) {
    throw new ApiError(fetchErrorCode(e), { detail: e?.message });
  }

  if (!response.ok) {
    throw classifyClaudeHttpError(response.status, await response.text(), response.headers.get('retry-after'));
  }

  return extractClaudeText(await response.json());
}
