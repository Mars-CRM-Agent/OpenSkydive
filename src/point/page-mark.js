// Which requests mark something that is on the page ("给第二行代码下面画一条线", "draw an arrow to the second line").
// The planner needs a picture of the screen before it can answer them: without one it gave the mouse pointer's
// position, or made coordinates up, and called it marked (8 of 12 live takes on a code page, 2026-12-25).
import { APP, onThing } from "./screen-draw.js";

const MARKS = /圈出|圈起|圈一下|圈住|圈上|[把将將].{1,40}圈|框出|框起|框一下|框住|框上|[把将將].{1,40}框|标出|標出|标注|標註|标一下|標一下|高亮|下[划劃][线線]|[划劃][线線]|[画畫划劃][^，。,.]{0,6}(?:线|線|框|圈|箭头|箭頭)|(?:屏幕|螢幕|页面|頁面)[^，。,.]{0,20}[写寫标標]|\b(?:circle|underline|highlight|annotate|box|arrow|mark up)\b/i;
// Marks that belong to a document or a list, not to the screen: a highlighted cell, a post, a read message.
const ELSEWHERE = /朋友圈|已读|已讀|标记为|標記為|单元格|單元格|加粗|文件夹|資料夾|对话框|對話框|输入框|輸入框|搜索框|搜尋框|\bmark(?:ed)? (?:it |them |this |all )?as\b|\b(?:cell|inbox|check ?box|text ?box|dialog box|search box|dropbox)\b/i;
// The user points: the pointer or the newest point mark is the place.
const HERE = /这里|這裡|这儿|這兒|此处|此處|鼠标|鼠標|滑鼠|光标|游標|指针|指標|我指|这个|這個|那个|那個|\b(?:here|this|that|pointer|cursor|mouse|pointing)\b/i;
// Words that only say how to mark: what is left names the thing.
const HOW = /在|到|我|你|请|請|帮|幫|给|給|把|将|將|的|上面|上|里|裡|屏幕|螢幕|画面|畫面|圈出来|圈出來|圈|框|标注|標註|标|標|画|畫|划|劃|线|線|箭头|箭頭|出来|出來|出|起来|一下|一个|一個|一条|一條|个|個|条|條|红色|紅色|蓝色|藍色|[\s\p{P}]|\b(?:please|can|you|draw|a|an|the|on|my|screen|circle|underline|highlight|annotate|box|arrow|line|red|blue|it|for|me)\b/giu;
const FIX = /标|標|圈|框|线|線|箭头|箭頭|位置|看不清|不清楚|重新|再[画畫写寫]|错|錯|不对|不對|\b(?:wrong|again|unclear|mark|line|box|circle|move)\b/i;

// The words to write are not about the place: "旁边写上：这里要注意", "标注几个字，这里要注意" do not point.
const about = (text) => String(text ?? "").replace(/([几幾]个字|[几幾]個字|一行字|一句话|一句話|文字)[，,：:。.？?].*$/u, "$1").replace(/(?:写上|寫上|写着|寫著|写|寫)[：:"“「]?.*$/u, (s) => (/^(?:写着|寫著)/.test(s) ? s : ""));
export const pointsHere = (text) => HERE.test(about(text).replace(/["“「『].*?["”」』]/gu, ""));
const named = (text) => about(text).replace(HOW, "").length >= 2;

/** This request marks a thing it names: not a place the user points at, not a drawing, not a mark inside an app. */
export const marksPage = (text) => typeof text === "string" && (MARKS.test(text) || onThing(text)) && !ELSEWHERE.test(text) && !APP.test(text) && named(text) && !pointsHere(text);
// Words that change an earlier request: the earlier words are not part of it.
const CHANGES = /不是|不对|不對|别|別|不要|错|錯|另|而是|改成|换成|換成|\b(?:not|wrong|instead|other|another)\b/i;
const PIECE = /[几幾][个個]字|一行字|旁[边邊]/gu;
/**
 * The request a run is on, from the user's words in it (said, oldest first). Spoken with pauses it comes in pieces ("在屏幕上
 * 给第二行代码。旁边。" "标注。" "几个字？" "这里要注意。"): from the last piece alone no line was named, and the note went to the
 * middle of the page (macOS, 2026-12-26). Pieces are joined back until they name what to mark.
 */
export function requestOf(said) {
  const all = (said ?? []).map((s) => String(s ?? "")), whole = (s) => marksPage(s) && about(s).replace(PIECE, "").replace(HOW, "").length >= 2;
  let out = all.at(-1) ?? "";
  for (let i = all.length - 2; i >= 0 && !whole(out) && !CHANGES.test(out); i--) {
    const before = all[i].replace(/[。.？?！!，,\s]+$/u, "").replace(/[。？！](?=旁|上|下|的|那|这|這)/gu, "");
    out = before + (/[a-z\d]$/i.test(before) ? " " : whole(before) || /(?:字|[写寫]上?)$/u.test(before) ? "，" : "") + out;
  }
  return marksPage(out) ? out : all.at(-1);
}
/** "That is the wrong line", after a mark: it is marked again from a new picture. */
export const fixesMark = (text) => typeof text === "string" && text.length <= 80 && FIX.test(text) && !ELSEWHERE.test(text) && !APP.test(text) && !pointsHere(text);

export const MARK_FIRST = " The user wants something on this page marked. Find it in this picture, then call mark_screen once with items, in this picture's coordinates " +
  "(never shape with x and y alone, never the mouse pointer's position): a rect, underline or arrow takes text, the words it marks exactly as printed; " +
  "words the user wants written are a text item with x and y just beside what they are about. Draw it now: nothing is drawn for this request yet.";

const SHAPE = { ring: "circle", box: "rect", arrow: "arrow", underline: "underline" };
/**
 * A classic call ({shape, x, y}) of a run that was asked to mark a named thing: {error} when its spot is the mouse
 * pointer, else the same mark as an item, placed as items are (aim.js). Null: the call stands as it is.
 */
export function classicToItem(args, { said = "", context = null } = {}) {
  if (Array.isArray(args.items) || args.strokes || args.look === true || args.clear === true && args.x == null) return null;
  const type = SHAPE[args.shape ?? "ring"];
  if (!type || context?.point?.batch || context?.screenDraw || !(marksPage(said) || (context?.marked && fixesMark(said)))) return null;
  const p = context?.pointer, given = Number.isFinite(args.x) && Number.isFinite(args.y);
  if (!given || (p && Math.hypot(args.x - p.x, args.y - p.y) <= 3)) return { error: given ? "that is where the mouse pointer is, and the user did not point: they named something on the page." : "the call does not say where the mark goes." };
  const { shape, x, y, size, seconds, ...rest } = args;
  return { args: { ...rest, items: [{ type, x, y, ...(type === "circle" && { r: size ?? 40 }) }] } };
}

const ANALYSIS = /分析|解释|解釋|说明|說明|点评|點評|评语|評語|\b(analy[sz]e|analysis|explain|explanation|comment|commentary)\b/i;
const NOTE_WORDS = /批注|注释|註釋|写上|寫上|[几幾][个個]字|一行字|一句话|一句話|\bnotes?\b/i;
export const EXPLAIN = new RegExp(`${ANALYSIS.source}|${NOTE_WORDS.source}`, "i");
// A mark on something is asked for: words alone do not answer it. Answers and labels are words.
const STROKE = /圈|框|划线|劃線|下划|下劃|箭头|箭頭|标出|標出|标记|標記|标一下|標一下|\b(circle|box|frame|underline|arrow|highlight|mark)\b/i, WORDS = /答案|题|題|名称|名稱|\b(answers?|solve|questions?|labels?|names?)\b/i;
/** True when an automatic stroke may accompany a lone note (quoted.js, shape-box.js). */
export const wantsStroke = (said) => (STROKE.test(said ?? "") || (/标注|標註/.test(said ?? "") && EXPLAIN.test(said))) && !WORDS.test(said);
/** True when a stroke is required before the run may finish (markGap): words-only notes do not force a redraw. */
export const requiresStroke = (said) => (STROKE.test(said ?? "") || (/标注|標註/.test(said ?? "") && ANALYSIS.test(said))) && !WORDS.test(said);
