// Scoring shared by the on-device and cloud runs: character error rate on normalised text (case, spaces and
// punctuation dropped, small Arabic numbers read out in Chinese so "365" and "三百六十五" match) and product
// words kept.
const DIGITS = "零一二三四五六七八九";

/** 0..9999 as Chinese numerals (三百六十五, 十二). */
function zhNumber(n) {
  if (n < 10) return DIGITS[n];
  const units = [["千", 1000], ["百", 100], ["十", 10]];
  let out = "", zero = false;
  for (const [u, v] of units) {
    const d = Math.floor(n / v) % 10;
    if (d) { if (zero) out += "零"; out += (d === 1 && v === 10 && !out ? "" : DIGITS[d]) + u; zero = false; } else if (out) zero = true;
  }
  const last = n % 10;
  if (last) out += (zero ? "零" : "") + DIGITS[last];
  return out;
}

export const norm = (t) => String(t).toLowerCase()
  .replace(/\d{1,4}/g, (d) => (/[\u4e00-\u9fff]/.test(t) ? zhNumber(Number(d)) : d))
  .replace(/[×x](?=[\u4e00-\u9fff零一二三四五六七八九十])/g, "乘以")
  .replace(/[\s\p{P}\p{S}]/gu, "");

/** Edit distance over characters of the normalised texts, divided by the reference length. */
export function cer(ref, hyp) {
  const a = [...norm(ref)], b = [...norm(hyp)];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return { errors: prev[b.length], chars: a.length };
}

export const has = (text, word) => norm(text).includes(norm(word));

/** Speech onset and end in ms: the first and last 20 ms frames clearly above the clip's leading silence. */
export function speechSpan(s) {
  let first = -1, last = -1;
  for (let i = 0; i + 320 <= s.length; i += 320) {
    let sum = 0;
    for (let j = i; j < i + 320; j++) sum += s[j] * s[j];
    if (Math.sqrt(sum / 320) > 0.03) { if (first < 0) first = i; last = i + 320; }
  }
  return { onset: Math.max(0, first) / 16, end: Math.max(0, last) / 16 };
}

/** A 16 kHz mono PCM16 WAV file (44-byte header) as Float32 samples. */
export function wavSamples(buf) {
  const b = buf.subarray(44);
  const out = new Float32Array(b.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = b.readInt16LE(i * 2) / 32768;
  return out;
}

/** Totals for a list of per-clip rows: { cer, wordHit, words, clips, ... medians }. */
export function summarise(rows) {
  const sum = (f) => rows.reduce((n, r) => n + f(r), 0);
  const median = (xs) => { const v = xs.filter((x) => x != null).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
  const p90 = (xs) => { const v = xs.filter((x) => x != null).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length * 0.9)] : null; };
  return {
    clips: rows.length,
    cer: sum((r) => r.errors) / Math.max(1, sum((r) => r.chars)),
    words: sum((r) => r.words.length),
    wordHits: sum((r) => r.words.filter((w) => w.hit).length),
    firstMs: median(rows.map((r) => r.firstMs)),
    finalMs: median(rows.map((r) => r.finalMs)),
    finalP90Ms: p90(rows.map((r) => r.finalMs)),
  };
}
