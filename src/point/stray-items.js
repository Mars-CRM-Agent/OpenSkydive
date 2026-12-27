// What a planner leaves beside its answer that is no part of the drawing (macOS, 2026-12-27).
import { isData } from "./data-items.js";

const fin = Number.isFinite;
const bare = (v) => String(v ?? "").toLowerCase().replace(/\\[a-z]+|[^\p{L}\p{N}]/gu, "");
const isText = (it) => (it?.type ?? "text") === "text" && it?.text != null;

// The colour of the working at its own end: "= 25 m. , purple".
const COLOUR = /(?<=[。.；;)）\d\sa-z])\s*[,，]\s*(?:red|blue|green|purple|yellow|orange|black|white|gr[ae]y)\s*$/i;

const AREA = /^\s*(?:解答|答题|答題|作答|草稿)[区區]\s*$/;

// The share of a text's pairs of letters that the page has: a misread line has most of them, a sentence of the answer few.
function onPage(text, page) {
  const t = [...bare(text)], pairs = t.slice(1).map((c, i) => t[i] + c);
  return pairs.length ? pairs.filter((p) => page.includes(p)).length / pairs.length : 1;
}

/**
 * The items without a small box round the answer's own letter and without a "1." or "(1)" that numbers nothing; beside a figure given as
 * data, a line "under" a sentence that the page does not have is that sentence. words: the page's lines, null when unread.
 */
export function strayItems(items, words) {
  if (!Array.isArray(items) || items.length < 2) return items;
  const letters = items.filter((it) => isText(it) && /^\s*[A-H]\s*$/.test(it.text) && fin(it.x) && fin(it.y));
  const data = items.some(isData), page = words?.length && data ? bare(words.map((l) => (l.tokens ?? []).map((t) => t[0]).join("")).join(" ")) : null;
  const worked = items.some((it) => isText(it) && String(it.text).split(/\n|\\n/).length > 2);
  return items.map((it) => (isText(it) && /\n|\\n/.test(it.text) ? { ...it, text: String(it.text).replace(COLOUR, "") } : it)).filter((it) => {
    // "(As the figure shows)" by itself on the question, and a line under the answer area's own name.
    if ((data || worked) && isText(it) && /^\s*[(（]?\s*[见見如][左右上下]?[侧側]?(?:示意|受力|函[数數])?[图圖](?:所示)?\s*[)）]?[。.]?\s*$/.test(it.text)) return false;
    // The area's printed name written once more beside the working stood over its frame (macOS, 2026-12-27).
    if (worked && isText(it) && it.q == null && AREA.test(it.text)) return false;
    if (data && it?.type === "underline" && AREA.test(String(it.text ?? ""))) return false;
    if (it?.type === "rect" && !it.text && !it.label && it.w < 90 && it.h < 90 && letters.some((t) => t.x >= it.x && t.x <= it.x + it.w && t.y >= it.y && t.y <= it.y + it.h)) return false;
    return !(isText(it) && it.q == null && it.on !== "axes" && /^\s*\d{1,2}\s*[.．、]\s*$/.test(it.text));
  }).filter((it) => !(isText(it) && it.q != null && items.length > 2 && /^\s*[(（]\s*\d{1,2}\s*[)）]\s*$/.test(it.text) && bare(it.text) === bare(it.q))).map((it) => { // "(1)" as the answer to question (1)
    if (page == null || it?.type !== "underline" || !Array.isArray(it.from) || [...bare(it.text)].length < 8 || onPage(it.text, page) > 0.5) return it;
    return { type: "text", text: it.text, x: it.from[0], y: it.from[1], ...(it.color && { color: it.color }) };
  });
}
