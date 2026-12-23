#!/usr/bin/env node
// Offline screen-board runs (docs/screen-board.md): a rendered practice page stands in for the screen
// (OPENSKYDIVE_LOOK_FILE), the built-in planner gets the request with its look, and the board it draws is laid
// over the page (headless Chrome) and scored against answers.json, written before any run. No app, no pointer,
// nothing on the real screen: for choosing the model and level before the live runs (bench/board/live.js).
//   node bench/board/offline.js <page|all> [provider=openskydive-cloud] [reps=3] [level] [out dir]
// Pages: bench/board/pages/<page>.html rendered at 1512x982 points, 2x. Needs a signed-in account for the hosted models.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../../src/config.js";
import { Account } from "../../src/account/index.js";
import { ChatBrain } from "../../src/agent/chat.js";
import { plannerConfig } from "../../src/agent/settings.js";
import { AgentRun } from "../../src/agent/loop.js";
import { SYSTEM_PROMPT } from "../../src/agent/tools.js";
import { taskNotes } from "../../src/agent/notes.js";
import { spentSoFar } from "../../src/agent/credit-cap.js";
import { score } from "./score.js";

const here = dirname(fileURLToPath(import.meta.url));
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const [pageArg = "all", provName = "openskydive-cloud", repsArg = "3", level = "", outArg] = process.argv.slice(2);
const out = outArg ?? join(process.env.TMPDIR ?? "/tmp", "board-offline");
mkdirSync(out, { recursive: true });
const answers = JSON.parse(readFileSync(join(here, "answers.json"), "utf8"));
const pages = pageArg === "all" ? Object.keys(answers).filter((k) => !k.startsWith("_")) : [pageArg];

// Chrome writes the screenshot, then may exit non-zero when its teardown watchdog fires: the file decides.
const chrome = (args) => {
  const shot = args.find((x) => x.startsWith("--screenshot="))?.slice(13);
  if (shot) rmSync(shot, { force: true });
  try { execFileSync(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--user-data-dir=${join(out, "chrome-profile")}`, ...args], { stdio: "ignore", timeout: 60000 }); } catch (e) { if (!shot || !existsSync(shot)) throw e; }
};
function render(page) {
  const png = join(out, `${page}.png`);
  chrome(["--window-size=1512,982", "--force-device-scale-factor=2", `--screenshot=${png}`, `file://${join(here, "pages", `${page}.html`)}`]);
  return png;
}
// The board over the page, as the apps draw it (stroke over a thin halo, text with a halo), at 1x.
function overlay(png, board, file) {
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const paths = board.paths.map((p) => `<polyline points="${p.pts.map((q) => q.join(",")).join(" ")}" fill="${p.fill ? (p.fillColor ?? p.color) : "none"}" stroke="${p.color}" stroke-width="${p.width}" ${p.dash ? 'stroke-dasharray="7 5"' : ""} stroke-linecap="round" stroke-linejoin="round"/>`).join("");
  const texts = board.texts.map((t) => t.lines.map((l, i) => `<text x="${t.x}" y="${t.y + t.size * (i * 1.3 + 1)}" font-size="${t.size}" fill="${t.color}" paint-order="stroke" stroke="rgba(0,0,0,.35)" stroke-width="2">${esc(l)}</text>`).join("")).join("");
  const html = join(out, "overlay.html");
  writeFileSync(html, `<!DOCTYPE html><meta charset="utf-8"><body style="margin:0"><img src="file://${png}" style="position:absolute;left:0;top:0;width:1512px;height:982px">` +
    `<svg style="position:absolute;left:0;top:0" width="1512" height="982" font-family="PingFang SC, Helvetica">${paths}${texts}</svg>`);
  chrome(["--window-size=1512,982", "--force-device-scale-factor=1", "--allow-file-access-from-files", `--screenshot=${file}`, `file://${html}`]);
}

const cfg = loadConfig();
const account = new Account({ cfg });
const p = cfg.providers.find((x) => x.name === provName) ?? (() => { throw new Error(`no provider ${provName}`); })();
const rows = [];
for (const page of pages) {
  const png = render(page);
  process.env.OPENSKYDIVE_LOOK_FILE = png;
  process.env.OPENSKYDIVE_LOOK_DISPLAY = "0,0,1512,982";
  for (let rep = 1; rep <= Number(repsArg); rep++) {
    const brain = new ChatBrain(plannerConfig(p, level ? { reasoningBy: { [p.name]: level } } : {}));
    const events = [];
    const say = answers[page].say;
    const run = new AgentRun({ id: `board-${page}-${rep}-${Date.now()}`, instruction: say, brain, rt: { account, log: () => {}, run: (fn) => fn() }, emit: (e) => events.push(e),
      system: SYSTEM_PROMPT + taskNotes([say]), only: new Set(["mark_screen"]), verify: false, maxTurns: 6 });
    const t0 = Date.now();
    const result = await run.start();
    const marks = events.filter((e) => e.type === "mark" && e.board);
    const firstDraw = events.find((e) => e.type === "mark" && e.board)?.t;
    const last = marks.findLastIndex((m) => m.clear); // a fix call wipes what came before it
    const shown = last > 0 ? marks.slice(last) : marks;
    const board = { paths: shown.flatMap((m) => m.board.paths), texts: shown.flatMap((m) => m.board.texts) };
    const notes = (run.thread?.log ?? []).filter((m) => m.role === "tool" && typeof m.content === "string" && m.content.startsWith("ok:")).map((m) => m.content);
    const fixes = notes.filter((n) => n.includes("Fix now")).length;
    const file = join(out, `${page}-${provName}-${level || "default"}-${rep}.png`);
    if (board.paths.length || board.texts.length) overlay(png, board, file);
    await new Promise((r) => setTimeout(r, 2500)); // receipts are written right after each call
    const spent = await spentSoFar({ id: run.id, rt: { account }, creditCap: 1e9, brain }).catch(() => null);
    const s = score(answers[page], board, notes.slice(-1));
    rows.push({ page, provider: provName, level: level || "default", rep, ok: result.ok, ...s, ms_to_draw: firstDraw ? firstDraw - t0 : null, ms: Date.now() - t0, fix_calls: fixes, mark_calls: marks.length,
      turns: result.turns, credits: spent?.spent ?? null, tokens: result.usage ?? null, file, answer: String(result.text).slice(0, 160) });
    console.log(JSON.stringify(rows.at(-1)));
  }
}
writeFileSync(join(out, `results-${provName}-${level || "default"}-${Date.now()}.json`), JSON.stringify(rows, null, 1));
console.table(rows.map(({ page, level, rep, correct, total, covered, ms_to_draw, credits }) => ({ page, level, rep, correct: `${correct}/${total}`, covered, ms_to_draw, credits })));
