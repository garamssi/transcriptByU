export const MAX_UNIT_CUES = 3;
export const MAX_UNIT_CHARS = 200;

const ABBREVIATIONS = new Set(['mr', 'mrs', 'ms', 'dr', 'vs', 'etc', 'e.g', 'i.e', 'jr', 'sr']);
const NUMBER_ABBREVIATIONS = new Set(['no', 'fig', 'st', 'vol', 'p']);

function sentenceEnds(text) {
  const ends = [];
  const re = /[.?!]+["')\]]*(?=\s|$)/g;
  let m;
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    const before = text.slice(0, m.index).match(/([A-Za-z.]+)$/)?.[1]?.toLowerCase();
    const next = text.slice(end).match(/^\s+(\S)/)?.[1];
    if (m[0][0] === '.' && before && ABBREVIATIONS.has(before)) continue;
    if (m[0][0] === '.' && before && NUMBER_ABBREVIATIONS.has(before) && next && /\d/.test(next)) continue;
    if (next && /[a-z]/.test(next)) continue;
    ends.push(end);
  }
  return ends;
}

export function buildSentenceUnits(lines) {
  const starts = [];
  let text = '';
  for (const line of lines) {
    if (text) text += ' ';
    starts.push(text.length);
    text += line;
  }
  const cueSpan = i => [starts[i], starts[i] + lines[i].length];

  const sentences = [];
  let s = 0;
  for (const e of [...sentenceEnds(text), text.length]) {
    const start = text.slice(s, e).search(/\S/);
    if (start !== -1 && e > s) sentences.push([s + start, e]);
    s = e;
  }

  const overlap = (a, b) => Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0]));
  const sentCues = sentences.map(() => []);
  const cueOwner = lines.map((_, i) => {
    let best = -1, bestLen = 0;
    sentences.forEach((sent, k) => {
      const len = overlap(cueSpan(i), sent);
      if (len > bestLen) { best = k; bestLen = len; }
    });
    return best;
  });
  cueOwner.forEach((k, i) => { if (k !== -1) sentCues[k].push(i); });
  sentences.forEach((sent, k) => {
    if (sentCues[k].length > 0) return;
    let best = -1, bestLen = 0;
    lines.forEach((_, i) => {
      const len = overlap(cueSpan(i), sent);
      if (len > bestLen) { best = i; bestLen = len; }
    });
    if (best !== -1) sentCues[k].push(best);
  });

  const units = [];
  const unitCues = [];
  sentences.forEach((sent, k) => {
    const cues = sentCues[k];
    if (cues.length === 0) return;
    const len = sent[1] - sent[0];
    const groups = Math.max(Math.ceil(cues.length / MAX_UNIT_CUES), cues.length > 1 ? Math.ceil(len / MAX_UNIT_CHARS) : 1);
    const per = Math.ceil(cues.length / Math.min(groups, cues.length));
    for (let g = 0; g < cues.length; g += per) {
      const part = cues.slice(g, g + per);
      const from = g === 0 ? sent[0] : Math.max(sent[0], cueSpan(part[0])[0]);
      const to = g + per >= cues.length ? sent[1] : Math.min(sent[1], cueSpan(part[part.length - 1])[1]);
      units.push(text.slice(from, to).trim());
      unitCues.push(part);
    }
  });

  const cueUnits = lines.map(() => []);
  unitCues.forEach((cues, u) => cues.forEach(i => cueUnits[i].push(u)));
  return { units, cueUnits, unitCues };
}
