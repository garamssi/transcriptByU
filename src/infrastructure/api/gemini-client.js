import { ApiError, fetchErrorCode, classifyGeminiHttpError, extractGeminiText } from '../../domain/api-error.js';
import { API_REQUEST_TIMEOUT_MS } from '../../domain/constants.js';

export async function callGemini(systemPrompt, userText, apiKey, model, maxTokens) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  const genConfig = { maxOutputTokens: maxTokens };
  if (model.includes('flash') && !model.includes('flash-lite')) {
    genConfig.thinkingConfig = { thinkingLevel: 'LOW' };
  }

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userText }] }],
        generationConfig: genConfig
      }),
      signal: AbortSignal.timeout(API_REQUEST_TIMEOUT_MS),
    });
  } catch (e) {
    throw new ApiError(fetchErrorCode(e), { detail: e?.message });
  }

  if (!response.ok) {
    throw classifyGeminiHttpError(response.status, await response.text());
  }

  return extractGeminiText(await response.json());
}
