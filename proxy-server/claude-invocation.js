const MODEL_PATTERN = /^[A-Za-z0-9._:-]+$/;

function assertValidModel(model) {
  if (model && !MODEL_PATTERN.test(model)) {
    throw new Error(`INVALID_MODEL: ${model}`);
  }
}

function buildClaudeInvocation({ prompt, model, isWindows, timeout }) {
  assertValidModel(model);
  const modelArgs = model ? ['--model', model] : [];
  const options = { timeout, stdio: ['pipe', 'pipe', 'pipe'] };
  if (isWindows) options.shell = true;

  return {
    command: 'claude',
    args: ['-p', '--effort', 'low', ...modelArgs],
    options,
    stdinInput: prompt,
  };
}

module.exports = { assertValidModel, buildClaudeInvocation, MODEL_PATTERN };
