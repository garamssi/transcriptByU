export function parseBatchResponse(responseText, expectedCount) {
  let cleaned = responseText.replace(/```[\s\S]*?```/g, (match) => {
    return match.replace(/^```\w*\n?/, '').replace(/\n?```$/, '');
  });
  cleaned = cleaned.replace(/^```\w*$/gm, '');

  const lines = cleaned.split('\n').filter(l => l.trim());
  const result = new Map();

  for (const line of lines) {
    const trimmed = line.trim();
    const pipeIdx = trimmed.indexOf('|');
    if (pipeIdx === -1) continue;
    const num = parseInt(trimmed.slice(0, pipeIdx).trim());
    const text = trimmed.slice(pipeIdx + 1).trim();
    if (!isNaN(num) && num > 0 && text && (!expectedCount || num <= expectedCount)) {
      result.set(num, text);
    }
  }

  if (result.size === 0 && expectedCount && lines.length === expectedCount) {
    for (let i = 0; i < lines.length; i++) {
      const text = lines[i].trim();
      if (text) result.set(i + 1, text);
    }
  }

  return result;
}
