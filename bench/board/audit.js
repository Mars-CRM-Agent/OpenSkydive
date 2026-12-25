#!/usr/bin/env node
// Placement audit of live screen-board takes (docs/screen-board.md), for the test report: for every take, the board
// as it was drawn (the service's events) and as the current code places the planner's same items (a replay on the
// look the planner saw, OPENSKYDIVE_BOARD_DUMP), each checked against the picture's printed words (this Mac's text
// recognition): which word each circle goes round, and whether each short answer stands on a blank. Both boards are
// laid side by side on the look with headless Chrome for the eye check that decides.
//   node bench/board/audit.js <session out dir> <out dir> [take...]
// The window is picked as live picks it (pickWindow) from the look's window list. A round recorded before looks kept
// that list takes one rebuilt from what was on that screen: AUDIT_WINDOWS=<json file of the list>.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runOf } from "./run-of.js";
import { ocrDarwin } from "../../src/point/ocr-darwin.js";
import { readingOrder } from "../../src/point/snap.js";
import { emptyBrackets, gridBrackets } from "../../src/point/snap-bracket.js";
import { blanksOf } from "../../src/point/place.js";
import { withoutPrintedStrokes } from "../../src/point/place-question.js";
import { forgetLook, takeLook, latestLook } from "../../src/point/look.js";
import { markScreen } from "../../src/point/mark.js";
import { checkFigures } from "../../src/point/figure-check.js";
import { pickWindow } from "../../src/point/look-win32.js";
import { cardOnWriting, textOnFigure } from "../../src/point/board-checks.js";
import { inkCheck, inkVerdict, pressing, rgbOf } from "./ink.js";
import { cardOnPrint, underlineCheck } from "./sentence-check.js";

// The Windows app's result card while the board showed: the last "board: card at x0,y0,x1,y1" line of its crash.log
// (copied into the session dir) within the take, in screen pixels as the board's own.
let cardCache = null;
const cardLines = () => cardCache ??= existsSync(join(dir, "crash.log")) ? readFileSync(join(dir, "crash.log"), "utf8").split("\n").map((l) => /^(\S+) \[\d+\] board: card at (-?\d+),(-?\d+),(-?\d+),(-?\d+)/.exec(l)).filter(Boolean)
  .map((m) => ({ t: Date.parse(m[1]), box: { x0: +m[2], y0: +m[3], x1: +m[4], y1: +m[5] } })) : [];
// The Windows app hides a board while it judges another window in front ("board: hidden"): a take whose board was
// hidden and not shown again before it ended showed nothing (v16, 2026-12-24).
const hiddenIn = (t0, t1) => {
  const log = existsSync(join(dir, "crash.log")) ? readFileSync(join(dir, "crash.log"), "utf8").split("\n") : [];
  const ev = log.map((l) => /^(\S+) \[\d+\] board: (hidden|shown);/.exec(l)).filter(Boolean).map((m) => ({ t: Date.parse(m[1]), hidden: m[2] === "hidden" })).filter((e) => e.t >= t0 && e.t <= t1);
  return ev.length ? ev.at(-1).hidden : false;
};
const cardIn = (t0, t1) => cardLines().filter((c) => c.t >= t0 && c.t <= t1).at(-1)?.box ?? null;

// Working a figure runs into, on the last call's board (board-checks.js): each drawn item but text, circles and
// underlines is a figure with its labels.
const onFigure = (items, board) => {
  const figs = new Set((items ?? []).map((it, i) => (["text", "circle", "underline", undefined].includes(it?.type) ? -1 : i)).filter((i) => i >= 0));
  return board ? textOnFigure(board.paths, board.texts, [...figs].map((i) => new Set([i]))).map((c) => `text ${c.text} on figure ${c.figure}`) : [];
};

const [dir, out, ...only] = process.argv.slice(2);
const rebuilt = process.env.AUDIT_WINDOWS ? JSON.parse(readFileSync(process.env.AUDIT_WINDOWS, "utf8")) : null;
mkdirSync(out, { recursive: true });
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const looks = readdirSync(join(dir, "dump")).filter((f) => f.endsWith("-look.json")).map((f) => ({ at: Number(f.split("-")[0]), file: join(dir, "dump", f.replace(".json", ".png")), ...JSON.parse(readFileSync(join(dir, "dump", f), "utf8")) }));
// A round prefix may carry a letter (v18f-, v18q-): without it the key was never found and its checks did not run.
const page = (id) => id.replace(/^((blaze|r|w|dark|final|[mv][0-9]+[a-z]?)-)+/, "").replace(/-\d+$/, "");
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");

// The final board of a run: from the last call that wiped first.
function finalBoard(marks) {
  const last = marks.findLastIndex((m) => m.clear);
  const shown = last > 0 ? marks.slice(last) : marks;
  return { paths: shown.flatMap((m) => m.board.paths), texts: shown.flatMap((m) => m.board.texts) };
}

// What the board does on the picture: circled words and answers on blanks.
const keys = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8"));
const flat = (v) => String(v).normalize("NFKC").replace(/[\s−–]/g, (c) => (/\s/.test(c) ? "" : "-")).toLowerCase();
function check(board, look, lines, crops = [], key = null) {
  const s = look.display.width / look.image.width, X = (x) => (x - look.display.x) / s, Y = (y) => (y - look.display.y) / s;
  const tokens = lines.flatMap((l) => l.tokens);
  const circles = board.paths.filter((p) => p.closed && !p.fill && p.pts.length > 40).map((p) => {
    const xs = p.pts.map((q) => X(q[0])), ys = p.pts.map((q) => Y(q[1]));
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    // A choice label read together with its choice counts by the label's own share of the token.
    // Any case: Windows read option C as "c.aーa=a" (v25), and the whole line counted, 51 px off the ring.
    const part = (t) => { const m = /^[(（]?[A-Ha-h][.．、)）]/.exec(String(t[0])); return m ? [m[0], t[1], t[2], (t[3] * m[0].length) / [...String(t[0])].length, t[4]] : t; };
    const near = tokens.map(part).map((t) => ({ t, d: Math.hypot(t[1] + t[3] / 2 - cx, t[2] + t[4] / 2 - cy) })).sort((a, b) => a.d - b.d)[0];
    crops.push([cx, cy, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)]);
    return near ? `${near.t[0]}${near.d > 20 ? `（偏 ${Math.round(near.d)}px）` : ""}` : "?";
  });
  // Short one-line answers on the page (light background) are expected on a blank.
  // Less what the words show is print (一 of "一、填空题", a footer's rule): as the board seats answers (Mac, 2026-12-25).
  const blanks = withoutPrintedStrokes(blanksOf(look), lines, look);
  const g = look.grid, light = (t) => { const c = Math.floor(X(t.x + t.size) / g.cell), r = Math.floor(Y(t.y + t.size * 0.6) / g.cell); return (g.lum[r * g.cols + c] ?? 0) > 150; };
  // A figure's labels (within 24 px of a drawn shape) are not answers either.
  const figure = board.paths.filter((p) => !p.underline && !(p.closed && !p.fill && p.pts.length > 40)).map((p) => ({ x0: Math.min(...p.pts.map((q) => q[0])), x1: Math.max(...p.pts.map((q) => q[0])), y0: Math.min(...p.pts.map((q) => q[1])), y1: Math.max(...p.pts.map((q) => q[1])) }));
  // A caption counts as well: within twice its size above or below a shape, as the board keeps it (labels.js clearFigures).
  const onFigure = (t) => figure.some((f) => { const v = Math.max(24, t.size * 2); return t.x < f.x1 + 24 && t.x + t.size * 2 > f.x0 - 24 && t.y < f.y1 + v && t.y + t.size > f.y0 - v; });
  // A choice letter goes in the question's brackets, not on a blank.
  const answers = board.texts.filter((t) => t.lines.length === 1 && t.lines[0].length <= 24 && !/^[A-Za-z]'?$/.test(t.lines[0].trim()) && !onFigure(t) && light(t)).map((t) => {
    const bottom = t.y + t.size * 1.12;
    const at = blanks.findIndex((l) => Math.abs(l.y - bottom) <= t.size * 0.45 + 2 && l.x0 < t.x + t.size && l.x1 > t.x);
    // The right blank, without text recognition (it misses question numbers and whole lines on Windows: v17, 2026-12-25):
    // the page's blanks as the pixels show them, in reading order from the page's top (each look is taken before any
    // scroll), against the key's answers in the same order. The key lists every blank of the page, a question's two
    // blanks included.
    // Only blanks on the paper (light above the rule): a window beside a narrower page has rules of its own (v15).
    // The median over a strip wider than the blank, so letters of the line above do not make paper look dark.
    const paper = (b) => { const r = Math.floor(Y(b.y) / g.cell) - 1, c0 = Math.floor(X(b.x0) / g.cell), c1 = Math.ceil(X(b.x1) / g.cell), v = [];
      for (let c = Math.max(0, c0 - 8); c < Math.min(g.cols, c1 + 8); c++) v.push(g.lum[r * g.cols + c] ?? 0);
      v.sort((p, q) => p - q); return v.length > 0 && v[v.length >> 1] > 150; };
    const order = [...blanks.keys()].filter((i) => paper(blanks[i])).sort((p, q) => (Math.abs(blanks[p].y - blanks[q].y) > 8 ? blanks[p].y - blanks[q].y : blanks[p].x0 - blanks[q].x0));
    const rank = at < 0 ? -1 : order.indexOf(at), want = key?.blanks?.[rank];
    const right = want == null ? null : want.split("|").some((w) => flat(t.lines[0]).includes(flat(w)));
    return { text: t.lines[0], on: at >= 0, right };
  });
  // A choice letter written as the answer belongs in its question's empty brackets.
  const letters = board.texts.filter((t) => /^[A-D]$/.test(t.lines[0]?.trim() ?? "") && light(t) && !onFigure(t)).map((t) => {
    const cx = X(t.x + t.size * 0.3), cy = Y(t.y + t.size * 0.6), ob = emptyBrackets(lines, cx, cy, 400), hit = gridBrackets(look.grid, ob?.x ?? cx, ob?.y ?? cy, ob ? Math.max(40, ob.h * 1.5) : 400) ?? ob;
    // Between the brackets: when their gap is known, the letter (about 0.65 of its size wide) stays inside it, so one on
    // ")" fails (Mac m23 function-1/3, 2026-12-25, passed the looser centre test).
    const half = (t.size * 0.65) / 2 / s, fits = !hit?.w || Math.abs(hit.x - cx) + half <= hit.w / 2 + 2;
    return { text: t.lines[0].trim(), in: !!hit && fits && Math.abs(hit.x - cx) <= hit.h * 0.9 && Math.abs(hit.y - cy) <= hit.h * 0.6 };
  });
  // A page with blanks: a short answer written on the dark beside the page is off it (Mac, 2026-12-25: "bigger" found no
  // blank, was moved off the print and landed left of the page; the light filter above did not count it at all).
  const offPage = key?.blanks ? board.texts.filter((t) => t.lines.length === 1 && t.lines[0].length <= 24 && !/^[A-Za-z]'?$/.test(t.lines[0].trim()) && !onFigure(t) && !light(t)).map((t) => t.lines[0]) : [];
  return { circles, answers, letters, offPage, svg: svgOf(board, X, Y, s) };
}

function svgOf(board, X, Y, s) {
  const paths = board.paths.map((p) => `<polyline points="${p.pts.map(([x, y]) => `${X(x)},${Y(y)}`).join(" ")}" fill="${p.fill ? (p.fillColor ?? p.color) : "none"}" stroke="${p.color}" stroke-width="${p.width / s}"/>`).join("");
  const texts = board.texts.map((t) => t.lines.map((l, i) => `<text x="${X(t.x)}" y="${Y(t.y) + (t.size / s) * (i * 1.3 + 1)}" font-size="${t.size / s}" fill="${t.color}">${esc(l)}</text>`).join("")).join("");
  return paths + texts;
}

const rows = [];
for (const take of readdirSync(dir).filter((d) => existsSync(join(dir, d, "events.txt")) && (!only.length || only.includes(d))).sort()) {
  const launch = Number(readFileSync(join(dir, take, "launch.ms"), "utf8").replace(/^\uFEFF/, "").trim());
  const run = runOf(readFileSync(join(dir, take, "events.txt"), "utf8"), launch);
  if (!run) continue;
  const calls = run.events.filter((e) => e.type === "tool" && e.name === "mark_screen" && e.state === "started" && Array.isArray(e.args?.items));
  const marks = run.events.filter((e) => e.type === "mark" && e.board);
  if (!calls.length || !marks.length) continue;
  const look = looks.filter((l) => l.at <= calls[0].t).at(-1);
  if (!look) continue;
  const png = readFileSync(look.file);
  // A Windows look is read by Windows' own recognizer (<look>.ocr.json, from ocr-win32.js on the Windows PC), as live.
  const saved = look.file.replace(/\.png$/, ".ocr.json");
  const lines = readingOrder(existsSync(saved) ? JSON.parse(readFileSync(saved, "utf8").replace(/^\uFEFF/, "")) : await ocrDarwin(look.file, look.image.width, look.image.height));
  forgetLook();
  // The window as live picks it: from the round's own window list when the look kept one (Windows), else as recorded.
  const windows = Array.isArray(look.windows) ? look.windows : rebuilt;
  const window = windows ? pickWindow(windows, ["OpenSkydive", "OpenSkydive.Win", "openskydive-native"]) : look.window;
  await takeLook({ norm: look.norm, take: async () => ({ display: look.display, dpi: look.dpi, window, windows, png }), encode: async (p) => p, ocr: async () => lines });
  const lookNow = latestLook();
  const tested = [];
  const asTested = check(finalBoard(marks), lookNow, lines, tested, keys[page(take)]);
  // Replay: every call of the run, in order, through the current code.
  const events = [];
  const asks = [];
  for (const c of calls) { const said = await markScreen({ args: c.args, context: { board: { norm: look.norm } }, emit: (e) => events.push(e) }); if (/crossed by/.test(String(said))) asks.push(String(said).match(/item \d+ \(text\) is crossed[^;.]*/g)?.join("; ")); }
  const crops = [];
  const now = check(finalBoard(events.filter((e) => e.board)), lookNow, lines, crops, keys[page(take)]);
  // The figure check (shape, arc, clear, near) on each replayed call's board, as figure-check.js does on the take.
  const drawn = events.filter((e) => e.board), figures_now = calls.slice(-drawn.length).flatMap((c, k) => checkFigures(c.args.items, drawn[k].board).map((p) => `${p.rule} ${p.item}: ${p.detail}`));
  const W = look.image.width, H = look.image.height;
  const html = join(out, `${take}.html`), shot = join(out, `${take}.png`);
  writeFileSync(html, `<!DOCTYPE html><meta charset="utf-8"><body style="margin:0;background:#111;display:flex;gap:8px">` +
    [["实测（原样）", asTested.svg], ["按最新代码回放", now.svg]].map(([label, svg]) => `<div style="position:relative;width:${W}px;height:${H}px"><img src="file://${look.file}" style="position:absolute;left:0;top:0"><svg style="position:absolute;left:0;top:0" width="${W}" height="${H}" font-family="PingFang SC">${svg}</svg><div style="position:absolute;left:12px;top:12px;font:600 28px PingFang SC;color:#fff;background:#0a84ff;padding:4px 12px;border-radius:8px">${label}</div></div>`).join(""));
  try { execFileSync(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--user-data-dir=${join(out, "chrome-profile")}`, `--window-size=${2 * W + 8},${H}`, "--force-device-scale-factor=1", "--allow-file-access-from-files", `--screenshot=${shot}`, `file://${html}`], { stdio: "ignore", timeout: 60000 }); } catch { /* the screenshot decides */ }
  // A close-up of each circle on both sides, for the eye check.
  [...tested.map((c) => [...c, 0, "tested"]), ...crops.map((c) => [...c, W + 8, "now"])].forEach(([cx, cy, w, h, dx, side], n) => {
    const cw = Math.round(Math.max(260, w * 3)), ch = Math.round(Math.max(120, h * 3));
    const x = Math.round(Math.max(0, Math.min(W - cw, cx - cw / 2)) + dx), y = Math.round(Math.max(0, Math.min(H - ch, cy - ch / 2)));
    try { execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", shot, "-vf", `crop=${cw}:${ch}:${x}:${y}`, join(out, `${take}-${side}-circle${n + 1}.png`)]); } catch { /* the full picture still shows it */ }
  });
  // What the user saw: the board's items in the take's own screen still, against the look taken before it (ink.js).
  const ts = run.events.map((e) => e.t).filter(Number.isFinite), hidden = ts.length ? hiddenIn(Math.min(...ts), Math.max(...ts) + 10000) : null;
  const still = join(dir, take, "drawn.png");
  const [sImg, lImg] = existsSync(still) ? [rgbOf(still), rgbOf(look.file)] : [null, null];
  const ink = sImg ? inkCheck(sImg, lImg, finalBoard(marks), look.display) : null;
  const pressed = sImg ? pressing(sImg, lImg, finalBoard(marks), look.display) : [];
  const tally = (a) => `${a.answers.filter((x) => x.on).length}/${a.answers.length}`;
  rows.push({ take, page: page(take), circles_as_tested: asTested.circles, circles_now: now.circles, answers_on_blank_as_tested: tally(asTested), answers_on_blank_now: tally(now),
    crossed_now: asks,
    wrong_blank_as_tested: asTested.answers.filter((x) => x.right === false).map((x) => x.text), wrong_blank_now: now.answers.filter((x) => x.right === false).map((x) => x.text),
    pressing_as_tested: pressed, letters_as_tested: asTested.letters, letters_now: now.letters, figures_now,
    figures_as_tested: checkFigures(calls.at(-1)?.args.items ?? [], marks.at(-1).board).map((p) => `${p.rule} ${p.item}: ${p.detail}`),
    off_page_as_tested: asTested.offPage, off_page_now: now.offPage,
    board_hidden_as_tested: hidden, ink_on_screen: ink && `${ink.shown}/${ink.items}`, on_screen: inkVerdict(ink, hidden),
    card_on_writing_as_tested: (() => { const ts = run.events.map((e) => e.t).filter(Number.isFinite), c = ts.length ? cardIn(Math.min(...ts), Math.max(...ts) + 10000) : null, b = finalBoard(marks); return c ? cardOnWriting(c, b.paths, b.texts) : null; })(),
    text_on_figure_as_tested: onFigure(calls.at(-1)?.args.items, marks.at(-1)?.board), text_on_figure_now: onFigure(calls.at(-1)?.args.items, drawn.at(-1)?.board),
    // An answer on a blank that the blank check could not judge (no key entry for its place) is a check that did not run.
    unchecked_as_tested: keys[page(take)]?.blanks ? asTested.answers.filter((x) => x.on && x.right == null).map((x) => x.text) : [],
    off_blank_as_tested: asTested.answers.filter((x) => !x.on).map((x) => x.text), off_blank_now: now.answers.filter((x) => !x.on).map((x) => x.text),
    // The main idea underlined whole, in one colour, and the card off the page's print (sentence-check.js).
    underline_as_tested: underlineCheck(lines, finalBoard(marks).paths, keys[page(take)]?.sentence, look),
    underline_now: underlineCheck(lines, finalBoard(events.filter((e) => e.board)).paths, keys[page(take)]?.sentence, look),
    card_on_print_as_tested: (() => { const ts = run.events.map((e) => e.t).filter(Number.isFinite); return cardOnPrint(ts.length ? cardIn(Math.min(...ts), Math.max(...ts) + 10000) : null, lines, look); })(),
    shot });
  // The program's verdict on the take as tested; the eye check of every still still decides.
  const r = rows.at(-1), why = [];
  if (!r.on_screen.pass) why.push(`not on screen: ${r.on_screen.why}`);
  if (r.off_blank_as_tested.length) why.push(`off blank: ${r.off_blank_as_tested.join(", ")}`);
  if (r.unchecked_as_tested.length) why.push(`blank check did not run for: ${r.unchecked_as_tested.join(", ")}`);
  if (r.wrong_blank_as_tested.length) why.push(`another question's blank: ${r.wrong_blank_as_tested.join(", ")}`);
  // Ink on a glyph fails; touching one ("~") is a minor note: the founder passed m21 blanks-2/3 with "a(a+2)(a-2)" touching "=".
  const onPrint = (r.pressing_as_tested ?? []).filter((x) => !x.startsWith("~")), touching = (r.pressing_as_tested ?? []).filter((x) => x.startsWith("~"));
  if (onPrint.length) why.push(`answer on the print beside its blank: ${onPrint.join("; ")}`);
  if (r.text_on_figure_as_tested?.length) why.push("text on a figure");
  // Gates added after Mac m21 passed the audit with 8 of 15 wrong (founder review, 2026-12-25).
  const kp = keys[page(take)] ?? {};
  const outside = (r.letters_as_tested ?? []).filter((x) => !x.in).map((x) => x.text);
  if (outside.length) why.push(`choice letter not in its question's brackets: ${outside.join(", ")}`);
  // The key's choice answers must be written in their brackets, not only circled (Mac m23 function-2, 2026-12-25).
  const missing = (kp.letters ?? []).filter((l) => !(r.letters_as_tested ?? []).some((x) => x.text === l));
  if (missing.length) why.push(`no letter in the brackets: ${missing.join(", ")}`);
  const ringed = (w) => (r.circles_as_tested ?? []).some((c) => !/偏/.test(c) && flat(c).startsWith(flat(w)));
  const unringed = (kp.circles ?? []).filter((w) => !ringed(w));
  if (unringed.length) why.push(`not circled: ${unringed.join(", ")}`);
  const touch = (kp.figure ?? []).some((f) => /^polygon/.test(f)) ? r.figures_as_tested.filter((x) => /^clear .*label .* touches/.test(x)) : [];
  if (touch.length) why.push(`label on a line: ${touch.join("; ")}`);
  const done = r.answers_on_blank_as_tested.split("/").map(Number)[0];
  // A minor fault (founder: "小问题"): listed apart, it does not fail the take.
  const minor = [];
  if (touching.length) minor.push(`answer touches the print beside its blank: ${touching.map((x) => x.slice(1)).join("; ")}`);
  if (kp.scrollTest && done < kp.blanks.length && !/滚动|向下|遮挡|scroll|cut off/i.test(run.final?.text ?? "")) minor.push(`${kp.blanks.length - done} blank(s) unanswered and the reply does not say they need a scroll`);
  if (r.off_page_as_tested.length) why.push(`answer off the page: ${r.off_page_as_tested.join(", ")}`);
  const astray = r.figures_as_tested.filter((x) => x.startsWith("vertex "));
  if (astray.length) why.push(`vertex letter astray: ${astray.join("; ")}`);
  if (r.card_on_writing_as_tested === true) why.push("card on the writing");
  if (r.card_on_print_as_tested?.length) why.push(`card on the page's print: ${r.card_on_print_as_tested.join(" | ")}`);
  if (r.underline_as_tested && !r.underline_as_tested.pass) why.push(r.underline_as_tested.why);
  r.pass = !why.length; r.fail_why = why; r.minor = minor;
  console.log(JSON.stringify(r));
}
rmSync(join(out, "chrome-profile"), { recursive: true, force: true });
writeFileSync(join(out, "audit.json"), JSON.stringify(rows, null, 1));
