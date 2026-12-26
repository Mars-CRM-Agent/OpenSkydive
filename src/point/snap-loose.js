// Text as recognition misreads it (docs/screen-board.md): "patience is" comes back as "pahence IS" on Windows. When
// the words are not found as printed, they are matched word by word, in order, across up to three lines: a long word
// may differ by two letters, and up to one word in five may not match at all.
const key = (s) => String(s ?? "").toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "");

function near(a, b) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 2) return false;
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return d[b.length] <= 2;
}

/** [{lines: [tokens of each printed line]}] where `text` is printed, allowing misread words; [] for under 3 words. */
export function findLoose(lines, text) {
  const want = String(text ?? "").split(/\s+/).map(key).filter(Boolean);
  if (want.length < 3) return [];
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const seq = [];
    for (let j = i; j < Math.min(lines.length, i + 3); j++) for (const t of lines[j].tokens) if (key(t[0])) seq.push({ t, line: j });
    for (let a = 0; a < seq.length && seq[a].line === i; a++) {
      if (!near(key(seq[a].t[0]), want[0])) continue;
      let miss = 0, b = a;
      for (let w = 1; w < want.length; w++) {
        b++;
        if (b >= seq.length) { miss = Infinity; break; }
        if (!near(key(seq[b].t[0]), want[w])) miss++;
      }
      if (miss > Math.floor(want.length / 5) || !near(key(seq[b]?.t[0]), want.at(-1))) continue;
      const parts = new Map();
      for (const s of seq.slice(a, b + 1)) parts.set(s.line, [...(parts.get(s.line) ?? []), s.t]);
      out.push({ lines: [...parts.values()], exact: false, option: false });
    }
  }
  return out;
}
