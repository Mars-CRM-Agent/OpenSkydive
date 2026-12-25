// Hotword echo: Qwen3-ASR takes the vocabulary (hotwords) as a text prompt, and on speech it cannot place (a
// foreign name, a mumbled phrase) it sometimes writes that prompt back out instead of what was said: "Temu 拼多多
// 淘宝 天猫 京东 …", 40 app names for a 1-second take (AISHELL-1 round, 2026-12-25: 1 of 60 on a Mac, 2 of 60 on
// Windows). Such a text must never reach the agent as a command.

const norm = (s) => String(s ?? "").toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");

// At least this many distinct hotwords, and at most this share of the text left once they are taken out. A person
// naming six apps in one breath still gets a fresh decode without the prompt, not a dropped take.
const MIN_HITS = 6;
const MAX_REST = 0.25;

/** The comma-separated hotword list as distinct, non-empty words. */
export function hotwordWords(hotwords) {
  return [...new Set(String(hotwords ?? "").split(",").map((w) => w.trim()).filter(Boolean))];
}

/** True when `text` is mostly the hotword list itself: the model echoed its prompt. */
export function isHotwordEcho(text, hotwords) {
  const words = hotwordWords(hotwords);
  if (words.length < MIN_HITS) return false;
  let rest = norm(text);
  const total = rest.length;
  if (!total) return false;
  let hits = 0;
  // Longest first, so "企业微信" is taken out before "微信".
  for (const k of words.map(norm).filter(Boolean).sort((a, b) => b.length - a.length)) {
    if (!rest.includes(k)) continue;
    hits += 1;
    rest = rest.split(k).join("");
  }
  return hits >= MIN_HITS && rest.length <= total * MAX_REST;
}
