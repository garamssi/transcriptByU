import { resolveModel } from '../../domain/constants.js';
import { sanitizeApiKey } from '../../domain/api-error.js';

export async function getProviderConfig() {
  const stored = await chrome.storage.local.get([
    'provider',
    'claudeApiKey', 'geminiApiKey', 'claudeCodeUrl',
    'claudeModel', 'geminiModel', 'claudeCodeModel',
    'apiKey', 'model'
  ]);

  const provider = stored.provider || 'claude-code';
  let apiKey, model;

  if (provider === 'gemini') {
    apiKey = sanitizeApiKey(stored.geminiApiKey);
    model = stored.geminiModel || stored.model || 'gemini-3.8-flash';
  } else if (provider === 'claude-code') {
    apiKey = stored.claudeCodeUrl || 'http://localhost:3456';
    model = stored.claudeCodeModel || 'claude-sonnet-5-6';
  } else {
    apiKey = sanitizeApiKey(stored.claudeApiKey || stored.apiKey);
    model = stored.claudeModel || stored.model || 'claude-haiku-5-5';
  }

  model = resolveModel(provider, model);

  return { provider, apiKey, model };
}

export async function getSettings() {
  const s = await chrome.storage.local.get(['enabled']);
  return { enabled: s.enabled !== false };
}
