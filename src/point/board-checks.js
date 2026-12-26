// Automatic checks of a placed screen board (docs/screen-board.md), for tests and the live-round audit
// (bench/board/audit.js): each answer on its own blank, no block of working on a figure, the result card off the
// writing. They decide nothing on their own: the takes are still looked at one by one.
import { inkBox, isLabel, pathHits } from "./labels.js";

const meets = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const pad = (b, m) => ({ x0: b.x0 - m, y0: b.y0 - m, x1: b.x1 + m, y1: b.y1 + m });

/**
 * Answers not standing on their blank: answers [{item, blank: {x0, x1, y}}] (the blank each item is meant for).
 * On it means the text's ink sits just above the blank's line (its bottom within 0.6 of its size over the line,
 * not below it) and its middle within the blank's ends. Returns the item numbers that are off.
 */
export function offBlank(texts, answers) {
  return answers.filter(({ item, blank }) => {
    const t = texts.find((x) => x.item === item);
    if (!t) return true;
    const b = inkBox(t), mid = (b.x0 + b.x1) / 2;
    return !(mid >= blank.x0 && mid <= blank.x1 && b.y1 <= blank.y + 3 && b.y1 >= blank.y - t.size * 0.6);
  }).map((a) => a.item + 1);
}

/**
 * Blocks of working that a figure runs into: [{text, figure}] item numbers, for each text that is not a figure's own
 * label and is crossed by a figure's stroke or covered by one of its labels. groups: [Set of item indices].
 */
export function textOnFigure(paths, texts, groups) {
  const out = [];
  for (const t of texts.filter((x) => !isLabel(x) && !groups.some((g) => g.has(x.item)))) {
    const r = inkBox(t);
    const g = groups.find((s) => paths.some((p) => s.has(p.item) && pathHits(p, r)) || texts.some((o) => s.has(o.item) && meets(r, inkBox(o))));
    if (g) out.push({ text: t.item + 1, figure: Math.min(...g) + 1 });
  }
  return out;
}

/** Whether the card {x0, y0, x1, y1} covers any writing (a text's ink or a stroke), with a small margin. */
export function cardOnWriting(card, paths, texts, { margin = 2 } = {}) {
  const c = pad(card, -margin);
  return texts.some((t) => meets(c, inkBox(t))) || paths.some((p) => pathHits(p, c));
}
