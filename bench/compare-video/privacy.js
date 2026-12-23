#!/usr/bin/env node
// Finds personal text in recorded takes and where it sits, for the public cut of the comparison.
//
//   node bench/compare-video/privacy.js <results dir>... --out <public-blur.json> [--pattern <regex>] [--every 0.5]
//
// For every kept take (the newest row of each scenario and tool in each results dir) it reads frames
// with Vision text recognition at full resolution and writes, per take file, the boxes to blur:
// {"<take.mov>": [{from_s, to_s, x, y, w, h}]} in recording seconds and points of the recorded region
// (800 points wide, as compose.js BLUR). compose.js --privacy <file> blurs them. A box is padded by
// PAD points and by one sample on each side in time, and boxes that stay in place across samples are
// joined. The pattern defaults to PRIVATE: paths in the user's home, the account name the Mac shows,
// browser account chip and bookmarks bar, and iCloud document lists.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { BLUR } from "./compose.js";
import { SCENE_TEXT, inArea, ownFile, sceneLine } from "./lib/privacyText.js";
import { latest, readRows } from "./lib/results.js";
import { jxa, run } from "./lib/sh.js";

const REGION_W = 800, PAD = 6;
// The pattern adds this Mac's account name and COMPARE_PRIVATE_EXTRA (a regex kept out of the repository, e.g.
// names the user's own bookmarks or files carry).
const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export { SCENE_TEXT };
export const PRIVATE = [String.raw`/Users/|~/|Desktop/|Downloads/|Documents/|@[a-z0-9-]+\.[a-z]|Verify that it|Bookmarks|iCloud|[^.\s]\.numbers\b`,
  `\\b${escRe(userInfo().username)}\\b`, process.env.COMPARE_PRIVATE_EXTRA].filter(Boolean).join("|");
// A match on a browser bookmarks bar ("All Bookmarks" sits at its end) blurs the whole bar: the other
// bookmark titles are the user's too.
const ROW = /Bookmarks/i;
// The browser account chip ("Verify that it's you") starts with the account picture, left of its text.
const LEFT = /Verify that it/i;
// A file panel or Finder sidebar lists the user's folders, volumes and tags: a sidebar heading blurs the
// column under it to the bottom of the region.
const SIDEBAR = /^[•·\-\s]*(Recents|Favourites|Favorites|Locations|Tags|Shared|Applications)$/i;
const SIDEBAR_W = 180;
// A browser new-tab page shows the user's shortcut tiles under its search box: the search box text blurs
// the full width from there to the bottom of the region. OCR often reads the box cut short, with the logo as a
// letter in front ("G Ask Google or ty", measured 2026-12-19).
const NEWTAB = /^\W*Ask Google$|(Ask|Search) Google or( t|$)|Search Google or type a URL|Customi[sz]e Chrome|Add shortcut|开启 AI 模式/i;
// inScene: the line is inside a SCENE_TEXT area, where each sidebar row is judged on its own instead of the heading
// blurring the column (that column also covered the start of the file names in rename-files).
const isPrivate = (re, s, inScene = false) => re.test(s) || (!inScene && SIDEBAR.test(s.trim())) || NEWTAB.test(s) || ownFile(s);

const OCR = `ObjC.import('Foundation'); ObjC.import('Vision');
function run(argv) {
  const fm = $.NSFileManager.defaultManager, dir = argv[0];
  const names = ObjC.deepUnwrap(fm.contentsOfDirectoryAtPathError(dir, null)).filter((n) => n.endsWith('.jpg')).sort();
  const out = {};
  for (const n of names) {
    const h = $.VNImageRequestHandler.alloc.initWithURLOptions($.NSURL.fileURLWithPath(dir + '/' + n), $({}));
    const r = $.VNRecognizeTextRequest.alloc.init;
    r.recognitionLevel = 0;
    r.usesLanguageCorrection = false;
    r.recognitionLanguages = $((argv[1] || 'en-US,zh-Hans').split(','));
    h.performRequestsError($([r]), null);
    const lines = [];
    for (let k = 0; k < r.results.count; k++) {
      const o = r.results.objectAtIndex(k), b = o.boundingBox;
      lines.push({ s: ObjC.unwrap(o.topCandidates(1).objectAtIndex(0).string), x: b.origin.x, y: b.origin.y, w: b.size.width, h: b.size.height });
    }
    out[n] = lines;
  }
  return JSON.stringify(out);
}`;

const near = (a, b) => Math.abs(a.x - b.x) < 24 && Math.abs(a.y - b.y) < 24 && Math.abs(a.w - b.w) < 80;

// scene: {areas, allow, H} for a SCENE_TEXT scene (H: the region's height in points).
export async function scanTake(file, re, every = 0.5, scene = null) {
  const dir = mkdtempSync(join(tmpdir(), "osd-privacy-"));
  const cleanup = () => { try { rmSync(dir, { recursive: true, force: true }); } catch {} };
  const onSignal = (sig) => { cleanup(); process.exit(sig === "SIGINT" ? 130 : sig === "SIGHUP" ? 129 : 143); };
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, onSignal);
  try {
    await run("ffmpeg", ["-v", "error", "-hwaccel", "videotoolbox", "-i", file, "-vf", `fps=1/${every}`, "-q:v", "3", join(dir, "f%05d.jpg")], { timeout: 1800000 });
    // Vision finds far more Chinese lines with zh-Hans listed first (a scene's names, measured 2026-12-22); English still reads.
    const text = JSON.parse(await jxa(OCR, [dir, scene ? "zh-Hans,en-US" : "en-US,zh-Hans"], 3600000));
    const open = [], done = [];
    for (const name of Object.keys(text).sort()) {
      const t = (Number(name.slice(1, 6)) - 1) * every;
      const seen = new Set();
      const inScene = (l) => !!scene && inArea(l, scene.areas, scene.H);
      const sceneHit = (l) => inScene(l) && !scene.allow.test(sceneLine(l.s));
      for (const l of text[name].filter((l) => isPrivate(re, l.s, inScene(l)) || sceneHit(l))) {
        // Vision boxes are fractions of the frame with the origin at the bottom left; x and w go to
        // points here, y and h stay fractions of the height until the caller knows the frame size.
        const box = { x: l.x * REGION_W, w: l.w * REGION_W, yf: 1 - l.y - l.h, hf: l.h };
        if (ROW.test(l.s)) { box.x = 0; box.w = REGION_W; }
        if (LEFT.test(l.s)) { box.x -= 32; box.w += 32; }
        if (SIDEBAR.test(l.s.trim()) && !inScene(l)) { box.x = Math.max(0, box.x - 12); box.w = SIDEBAR_W; box.hf = 1 - box.yf; }
        if (NEWTAB.test(l.s)) { box.x = 0; box.w = REGION_W; box.hf = 1 - box.yf; }
        const key = { x: box.x, y: box.yf * 1340, w: box.w };
        const hit = open.find((o) => !seen.has(o) && near(o.key, key));
        if (hit) {
          hit.to_s = t; seen.add(hit);
          // Grow the box to cover every sample it was seen in.
          const x2 = Math.max(hit.x + hit.w, box.x + box.w), y2 = Math.max(hit.yf + hit.hf, box.yf + box.hf);
          hit.x = Math.min(hit.x, box.x); hit.yf = Math.min(hit.yf, box.yf); hit.w = x2 - hit.x; hit.hf = y2 - hit.yf;
          continue;
        }
        const o = { from_s: t, to_s: t, key, ...box, text: l.s, ...(sceneHit(l) ? { scene: true } : {}) };
        open.push(o); seen.add(o);
      }
      for (const o of open.filter((o) => !seen.has(o) && t - o.to_s > every * 2)) { done.push(o); open.splice(open.indexOf(o), 1); }
    }
    return [...done, ...open];
  } finally {
    for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.off(sig, onSignal);
    cleanup();
  }
}

async function size(file) {
  const out = await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", file]);
  const [w, h] = String(out.stdout ?? out).trim().split(",").map(Number);
  return { w, h };
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const dirs = args.filter((a, i) => !a.startsWith("--") && !["--out", "--pattern", "--every"].includes(args[i - 1]));
  const outFile = flag("--out"), every = Number(flag("--every") ?? 0.5);
  if (!dirs.length || !outFile) { console.error("usage: privacy.js <results dir>... --out <public-blur.json> [--pattern <regex>] [--every 0.5]"); return 2; }
  const re = new RegExp(flag("--pattern") ?? PRIVATE, "i");
  const map = existsSync(outFile) ? JSON.parse(readFileSync(outFile, "utf8")) : {};
  for (const dir of dirs) {
    for (const byTool of Object.values(latest(readRows(dir)))) for (const row of Object.values(byTool)) {
      if (!existsSync(row.file) || map[row.file]) continue;
      const { w, h } = await size(row.file);
      const pts = REGION_W / w, H = h * pts;
      const allow = SCENE_TEXT[row.scenario], scene = allow && { areas: BLUR[row.scenario] ?? [], allow, H };
      const boxes = (await scanTake(row.file, re, every, scene)).map((o) => ({
        from_s: Math.max(0, +(o.from_s - every).toFixed(2)), to_s: +(o.to_s + every).toFixed(2),
        x: Math.max(0, Math.round(o.x - PAD)), y: Math.max(0, Math.round(o.yf * H - PAD)),
        w: Math.round(o.w + 2 * PAD), h: Math.round(o.hf * H + 2 * PAD), text: o.text, ...(o.scene ? { scene: true } : {}),
      }));
      map[row.file] = boxes;
      writeFileSync(outFile, JSON.stringify(map, null, 1) + "\n");
      console.log(`${row.scenario}/${row.tool}: ${boxes.length} box(es)${boxes.length ? ` e.g. ${JSON.stringify(boxes[0].text)}` : ""}`);
    }
  }
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) main().then((c) => process.exit(c), (e) => { console.error(e.stack || e.message); process.exit(1); });
