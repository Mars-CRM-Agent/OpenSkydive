// A picture drawn on the user's screen itself ("在我屏幕上画一个鹈鹕骑自行车", "屏幕上面给我画一个正方形",
// "draw a cat on my screen"), not in a drawing app. Such a run gets mark_screen and this note, never the draw
// tool or the canvas note (tools.js drawNote): nothing opens, nothing comes to the front, and the planner
// designs the figure in its own units; markScreen then centres it on the display under the pointer and scales
// it to fit (fitFigure). Naming an app ("在备忘录里画", "用画图画", "in Notes") keeps the canvas route, and so
// does a bare "画一只猫". 0.1.50 sent all three of the founder's screen requests (2026-12-24) to Notes.
import { boardWords } from "./board-words.js";
import { marksPage } from "./page-mark.js";

// The screen, then up to 10 characters (a 上/上面/里, 我/你, 给我, 直接), then the verb; or the verb, then 在/到 the screen.
// 画面, 画质 and 画中画 are words about a picture, not the verb.
const VERB = "[画畫绘繪](?!面|质|質|中画|中畫)";
const SCREEN = "(?:屏幕|螢幕|萤幕|荧幕|熒幕|桌面)";
const ZH = new RegExp(`${SCREEN}[^，。,.!?！？；;]{0,10}?${VERB}|${VERB}[^，。,.!?！？；;]{0,8}?(?:在|到)(?:我|你)?(?:的)?(?:电脑|電腦)?${SCREEN}`);
const EN = /\b(?:draw|sketch|doodle|paint)\b[^.?!]{0,40}\bon(?:to)? (?:the |my |your |this )?(?:screen|desktop|display)\b|\bon (?:the |my |your )?(?:screen|desktop),? (?:please )?(?:draw|sketch|doodle)\b/i;
// A drawing app or a canvas in an app named in the same request: the picture goes there.
export const APP = /备忘录|備忘錄|画图|畫圖|小画家|小畫家|无边记|無邊記|预览|預覽|画布|畫布|画板|畫板|白板|幻灯片|幻燈片|\b(?:notes|paint|mspaint|freeform|preview|markup|keynote|powerpoint|ppt|excel|word|photoshop|figma|canvas|whiteboard)\b/i;
const DRAW = /画|畫|绘|繪|涂鸦|塗鴉|素描|\b(?:draw|drawing|sketch|paint|doodle)\b/i;

// A thread message carries context lines before the words ("[Pointer: over Notes …]", "[Screen: windows …]"): not the user's.
const words = (text) => String(text).split("\n").filter((l) => !/^\[.*\]$/.test(l.trim())).join("\n");
// A line, box, ring or arrow drawn at something ("给第二行代码下面画一条线", "画个箭头指向标题") marks the page; it is no
// picture of its own (page-mark.js). "在屏幕上面给我画一个圈" still is one.
const STROKE = new RegExp(`${VERB}[^，。,.]{0,6}(?:线|線|框|圈|箭头|箭頭)|[划劃][^，。,.]{0,3}[线線]`);
const AT = /(?:指向|指着|指著)(?!左|右|上|下)|[给給](?![我你俺它])|[把将將]|下面|下方|底下|旁边|旁邊|周围|周圍|外面|[围圍]住/;
const AT_EN = /\b(?:line|box|ring|circle|arrow)\b[^.?!]{0,40}\b(?:under|below|beneath|around|beside|next to|pointing (?:to|at)|points? (?:to|at)|to the|at the)\b/i;
export const onThing = (text) => { const t = words(text).replace(new RegExp(`${SCREEN}(?:上面|下面|里面|上|里|裡)?`, "g"), ""); return (STROKE.test(t) && AT.test(t)) || AT_EN.test(t); };
/** This one request asks for a picture on the screen itself, with no app named. */
export const screenDrawWords = (text) => typeof text === "string" && !onThing(text) && (ZH.test(words(text)) || EN.test(words(text))) && !APP.test(words(text));

/**
 * Where the user's latest picture request wants it: "screen", "canvas" (an app), or null (no picture asked).
 * `said`: the user's words, oldest first; the newest request that asks for a picture decides, so "在备忘录里画"
 * after a screen drawing goes to Notes, and "continue" after a screen drawing stays on the screen.
 */
export function drawTarget(said) {
  const texts = said.filter((t) => typeof t === "string");
  for (let i = texts.length - 1; i >= 0; i--) {
    if (screenDrawWords(texts[i])) return "screen";
    if (!APP.test(words(texts[i])) && (marksPage(texts[i]) || boardWords(texts[i]))) return null; // about the page: it does not go on with an earlier picture
    if (DRAW.test(words(texts[i]))) return "canvas";
  }
  return null;
}
const userTexts = (messages) => messages.filter((m) => m.role === "user" && typeof m.content === "string").map((m) => m.content);
export const wantsScreenDraw = (messages) => drawTarget(userTexts(messages)) === "screen";

// The figure's box in the planner's units, and how much of the display it may take once fitted.
export const FIGURE_UNITS = 600, FILL = 0.6;

/** Added to the system prompt of a screen drawing run (runs.js), in place of the canvas note. */
export const screenDrawNote = () => `\n\nThe user asked for a picture drawn on the screen itself. Draw it with one mark_screen call: shape "freehand", relative true, x and y left out, label a few words naming it, and strokes designed around [0, 0] in a box about ${FIGURE_UNITS} units wide and ${Math.round(FIGURE_UNITS * 0.75)} high (y grows downward). The service centres the figure on the user's screen and scales it to fit, so never open, observe or screenshot an app for it and never use the draw tool. Compose before you write points: a ground line under wheels or feet anchors a figure; parts that touch share their points (a rider on the seat, a frame meeting each wheel's hub, the neck meeting the body). Curves need many points (one every 10-20 units, at least 24 on a circle); bends under 50° are smooth curves, sharper turns corners. Use at most 40 strokes (a simple shape such as a square is one closed stroke: its first point repeated at the end). After the call, tell the user in one short sentence that it is on the screen.`;

const finite = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * Strokes centred on `display` ({x, y, width, height}, the mark's coordinates) and scaled so the figure's box
 * takes `fill` of it on its tighter side. A figure with no extent (a dot) is only moved.
 */
export function fitFigure(strokes, display, fill = FILL) {
  if (!display || !finite(display.width) || !finite(display.height) || !strokes.length) return strokes;
  const pts = strokes.flat();
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const w = x1 - x0, h = y1 - y0;
  const s = w > 0 || h > 0 ? Math.min(w > 0 ? (fill * display.width) / w : Infinity, h > 0 ? (fill * display.height) / h : Infinity) : 1;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const tx = display.x + display.width / 2, ty = display.y + display.height / 2;
  return strokes.map((st) => st.map(([x, y]) => [Math.round(tx + (x - cx) * s), Math.round(ty + (y - cy) * s)]));
}
