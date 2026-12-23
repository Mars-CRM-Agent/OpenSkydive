#!/usr/bin/env node
// Replays live takes through the text snap (src/point/snap.js): for each take, the planner's own mark_screen items
// (from the service's events) on the look it saw (OPENSKYDIVE_BOARD_DUMP), built as drawn then (no words) and as
// drawn now (words from this Mac's text recognition), laid side by side on the look picture with headless Chrome.
//   node bench/board/replay-snap.js <session out dir> <out dir> [take...]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildBoard, spaceOf } from "../../src/point/board.js";
import { snapItems } from "../../src/point/snap.js";
import { ocrDarwin } from "../../src/point/ocr-darwin.js";

const [dir, out, ...only] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const looks = readdirSync(join(dir, "dump")).filter((f) => f.endsWith("-look.json")).map((f) => ({ at: Number(f.split("-")[0]), ...JSON.parse(readFileSync(join(dir, "dump", f), "utf8")) }));
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");

function svg(board, look) {
  const s = look.display.width / look.image.width, X = (x) => (x - look.display.x) / s, Y = (y) => (y - look.display.y) / s;
  const paths = board.paths.map((p) => `<polyline points="${p.pts.map(([x, y]) => `${X(x)},${Y(y)}`).join(" ")}" fill="${p.fill ? (p.fillColor ?? p.color) : "none"}" stroke="${p.color}" stroke-width="${p.width / s}"/>`).join("");
  const texts = board.texts.map((t) => t.lines.map((l, i) => `<text x="${X(t.x)}" y="${Y(t.y) + (t.size / s) * (i * 1.3 + 1)}" font-size="${t.size / s}" fill="${t.color}">${esc(l)}</text>`).join("")).join("");
  return `${paths}${texts}`;
}

const rows = [];
for (const take of readdirSync(dir).filter((d) => existsSync(join(dir, d, "events.txt")) && (!only.length || only.includes(d)))) {
  const events = readFileSync(join(dir, take, "events.txt"), "utf8").split("\n").filter((l) => l.startsWith("data: ")).map((l) => { try { return JSON.parse(l.slice(6)); } catch { return null; } }).filter(Boolean);
  const call = events.filter((e) => e.type === "tool" && e.name === "mark_screen" && e.state === "started" && Array.isArray(e.args?.items)).at(-1);
  if (!call) continue;
  const look = looks.filter((l) => l.at <= call.t).at(-1);
  if (!look || !call.args.items.some((i) => ["circle", "underline"].includes(i.type))) continue;
  const png = join(dir, "dump", `${look.at}-look.png`);
  const t0 = Date.now(), words = await ocrDarwin(png, look.image.width, look.image.height), ocrMs = Date.now() - t0;
  const sp = spaceOf(look, { norm: look.norm, dpi: look.dpi });
  const kx = look.norm ? 1000 / look.image.width : 1, ky = look.norm ? 1000 / look.image.height : 1;
  const { items, snapped } = snapItems(call.args.items, words, { toItem: (v) => v * kx, toItemY: (v) => v * ky, fromItem: (v) => v / kx, fromItemY: (v) => v / ky });
  const before = buildBoard(call.args.items, sp), after = buildBoard(items, sp);
  const html = join(out, `${take}.html`), shot = join(out, `${take}.png`);
  const W = look.image.width, H = look.image.height;
  writeFileSync(html, `<!DOCTYPE html><meta charset="utf-8"><body style="margin:0;background:#111;display:flex;gap:8px">` +
    ["未校正（原坐标）", "按文字校正后"].map((label, i) => `<div style="position:relative;width:${W}px;height:${H}px"><img src="file://${png}" style="position:absolute;left:0;top:0"><svg style="position:absolute;left:0;top:0" width="${W}" height="${H}" font-family="PingFang SC">${svg(i ? after : before, look)}</svg><div style="position:absolute;left:12px;top:12px;font:600 28px PingFang SC;color:#fff;background:#0a84ff;padding:4px 12px;border-radius:8px">${label}</div></div>`).join(""));
  const prof = join(out, "chrome-profile");
  try { execFileSync(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--user-data-dir=${prof}`, `--window-size=${2 * W + 8},${H}`, "--force-device-scale-factor=1", "--allow-file-access-from-files", `--screenshot=${shot}`, `file://${html}`], { stdio: "ignore", timeout: 60000 }); } catch { /* the screenshot decides */ }
  rows.push({ take, snapped, ocr_ms: ocrMs, words: words.length, shot: existsSync(shot) ? shot : null });
  console.log(JSON.stringify(rows.at(-1)));
}
rmSync(join(out, "chrome-profile"), { recursive: true, force: true });
