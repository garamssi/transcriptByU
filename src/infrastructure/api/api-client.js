import { callClaude } from './claude-client.js';
import { callGemini } from './gemini-client.js';
import { callClaudeCode } from './claude-code-client.js';

export function callApi(systemPrompt, userText, provider, apiKey, model, maxTokens) {
  if (provider === 'gemini') {
    return callGemini(systemPrompt, userText, apiKey, model, maxTokens);
  }
  if (provider === 'claude-code') {
    return callClaudeCode(systemPrompt, userText, apiKey, model);
  }
  return callClaude(systemPrompt, userText, apiKey, model, maxTokens);
}
