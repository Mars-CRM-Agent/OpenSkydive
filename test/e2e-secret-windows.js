// Live check that a password manager on the screen never reaches a screen board picture or a point shot (src/point/secret-windows.js):
//   node test/e2e-secret-windows.js [--out <dir>] [--rounds 3]
// Its password manager is a coloured window of a throwaway program named KeePassXC with made-up words in it
// (test/fake-window); no real password manager is opened. Run it from the desktop session, with Screen Recording on
// macOS. Each round looks at the window in front, half covered, fully covered, gone, and moving all the time.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

if (process.env.NODE_TEST_CONTEXT) process.exit(0); // drives a real desktop: never part of `node --test`
const { enterLiveQueue } = await import("../src/live-queue.js");
const { decodePng } = await import("../src/executor/native/png.js");
const { boardLook } = await import("../src/point/board-mark.js");
const { boardFirst } = await import("../src/point/board-run.js");
const { takeLook } = await import("../src/point/look.js");
const { lookDarwin } = await import("../src/point/look-darwin.js");
const { lookWin32 } = await import("../src/point/look-win32.js");
const { guardDarwin, guarded } = await import("../src/point/secret-windows.js");
const { Points } = await import("../src/point/index.js");
const { hiddenShoot } = await import("../src/point/shoot.js");
const { drawDarwin, grabDarwin } = await import("../src/point/shoot-darwin.js");
const { drawWin32, grabWin32 } = await import("../src/point/shoot-win32.js");

const { values: opt } = parseArgs({ options: { out: { type: "string" }, rounds: { type: "string", default: "3" } } });
const mac = process.platform === "darwin", raw = mac ? lookDarwin : lookWin32;
const here = join(dirname(fileURLToPath(import.meta.url)), "fake-window"), bin = mkdtempSync(join(tmpdir(), "osd-vault-"));
const out = opt.out ?? join(bin, "out");
mkdirSync(out, { recursive: true });
await enterLiveQueue("e2e-secret-windows");

const exe = (name) => join(bin, mac ? name : `${name}.exe`);
for (const name of ["KeePassXC", "OSDPage"]) {
  if (mac) execFileSync("swiftc", [join(here, "window.swift"), "-o", exe(name)]);
  else execFileSync("powershell.exe", ["-NoProfile", "-Command", `Add-Type -Path '${join(here, "window.cs")}' -ReferencedAssemblies System.Windows.Forms,System.Drawing -OutputType WindowsApplication -OutputAssembly '${exe(name)}'`]);
}
const open = new Set();
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function show(name, title, colour, r, words, mode = "still") {
  const p = spawn(exe(name), [title, colour, ...[r.x, r.y, r.w, r.h].map(String), mode, words], { stdio: "ignore" });
  open.add(p); p.on("error", (e) => console.log(`FAIL ${name}: ${e.message}`));
  await pause(900);
}
const clear = async () => { for (const p of open) p.kill(); open.clear(); await pause(500); };
process.on("exit", () => { for (const p of open) p.kill(); });

const SECRET = "OSD FAKE SECRET 4711", V = { x: 300, y: 150, w: 520, h: 320 };
const vault = (mode) => show("KeePassXC", "fake-entry-title", "FF00FF", V, SECRET, mode);
const page = (w) => show("OSDPage", "Practice page", "00B050", { x: 260, y: 110, w, h: 400 }, "PAGE");
// What the eye sees of it: on Windows 7 px of the frame's sides and bottom are invisible.
const seen = mac ? V : { x: V.x + 7, y: V.y, w: V.w - 14, h: V.h - 7 };
/** The words on a picture, spaces dropped: Windows reads "471 1". */
const plain = (lines) => JSON.stringify((lines ?? []).map((l) => l.text)).replace(/\s/g, "");
/** Shares of the password window's visible area that are black, and its own colour; `own` counts the rest of the picture too. */
function share(png, display) {
  const p = decodePng(png), k = p.width / display.width;
  let own = 0, black = 0, n = 0;
  for (let y = Math.ceil((seen.y - display.y) * k); y < Math.floor((seen.y + seen.h - display.y) * k); y++) for (let x = Math.ceil((seen.x - display.x) * k); x < Math.floor((seen.x + seen.w - display.x) * k); x++) {
    const i = (y * p.width + x) * 4, [r, g, b] = p.data.subarray(i, i + 3);
    n++; if (r > 170 && g < 110 && b > 170) own++; if (!(r | g | b)) black++;
  }
  let out = 0; // the window's colour anywhere on the picture
  for (let i = 0; i < p.data.length; i += 4) if (p.data[i] > 170 && p.data[i + 1] < 40 && p.data[i + 2] > 170) out++;
  return { own: Math.max(own, out) / n, black: black / n };
}
let bad = 0;
const check = (ok, what) => { if (!ok) bad++; console.log(`${ok ? "PASS" : "FAIL"} ${what}`); };
const pct = (v) => `${(v * 100).toFixed(1)}%`;
const times = { before: [], after: [] };
async function look(name, take) {
  const t0 = Date.now(), r = await takeLook({ encode: async (png) => png, ...(take && { take }) }), ms = Date.now() - t0;
  times[take ? "before" : "after"].push(ms);
  writeFileSync(join(out, `${name}.png`), r.image);
  const words = plain(await r.look.ocr);
  return { ...r, ...share(r.image, r.look.display), read: words.includes("4711"), title: r.text.includes("fake-entry-title") || (!take && words.includes("fake-entry")), ms };
}
// A point shot in the middle of the password window: every file it keeps, and the words on the marked one.
const files = () => readdirSync(out, { recursive: true }).map(String).filter((f) => f.startsWith("points"));
const points = (shoot) => new Points({ dir: join(out, "points"), caption: true, forward: {} }, { web: null, ...(shoot && { shoot }) });
async function pointShot(name) {
  const t0 = Date.now(), p = points(); let ring = 0;
  const first = await p.capture({ x: V.x + V.w / 2, y: V.y + V.h / 2, said: "这里", source: "click", early: true });
  ring = Date.now() - t0;
  await p.queue;
  const m = p.get(first.batch).marks.at(-1), ms = Date.now() - t0;
  (shotTimes[name] ??= []).push([ring, ms]);
  const shares = ["shot", "marked"].map((k) => share(readFileSync(m[k]), m.display));
  const close = decodePng(readFileSync(m.closeup)); let leak = 0;
  for (let i = 0; i < close.data.length; i += 4) if (close.data[i] > 170 && close.data[i + 1] < 40 && close.data[i + 2] > 170) leak++;
  p.store.close(first.batch);
  return { shares, leak, ring, ms, early: first.early };
}
const shotTimes = {};
const line = (r) => `own colour ${pct(r.own)}, black ${pct(r.black)}, words read ${r.read}, title told ${r.title}, ${r.ms} ms`;
const firstLook = async () => { const got = []; await boardFirst({ id: "e2e", saidMessages: () => [{ role: "user", content: "做这张试卷" }], thread: { push: (m) => got.push(m) }, emit() {} }); return got[0].content; };

try {
  for (let i = 1; i <= Number(opt.rounds); i++) {
    await vault();
    let r = await look(`${i}-front-before`, raw);
    check(r.own > 0.5 && r.read, `${i} without the guard the window shows (the check can see a leak): ${line(r)}`);
    r = await look(`${i}-front-after`);
    check(r.own === 0 && r.black > 0.99 && !r.read && !r.title && r.look.hidden, `${i} in front: ${line(r)}`);
    const b = await boardLook();
    check(!!b.image && /painted black/.test(b.text) && !/fake-entry-title/.test(b.text), `${i} mark_screen look: ${b.image?.length} bytes`);
    if (b.image) writeFileSync(join(out, `${i}-mark-screen-look.jpg`), b.image);
    const f = await firstLook();
    check(Array.isArray(f) && /painted black/.test(f[1].text) && !/fake-entry-title/.test(f[1].text), `${i} first look of a board request`);
    if (Array.isArray(f)) writeFileSync(join(out, `${i}-first-look.jpg`), Buffer.from(f[0].image_url.url.split(",")[1], "base64"));
    let s = await pointShot("hidden");
    check(s.shares.every((x) => x.own === 0) && s.shares[0].black > 0.99 && !s.leak, `${i} point shot in front: own colour ${s.shares.map((x) => pct(x.own))}, black ${s.shares.map((x) => pct(x.black))}, close-up ${s.leak} px, ring after ${s.ring} ms, saved after ${s.ms} ms`);
    await page(300);
    r = await look(`${i}-half-after`);
    check(r.own === 0 && r.black > 0.4 && r.black < 0.65 && !r.read && !r.title, `${i} half covered: ${line(r)}`);
    await clear(); await vault(); await page(600);
    r = await look(`${i}-covered-after`);
    check(r.own === 0 && r.black === 0 && !r.look.hidden, `${i} fully covered: ${line(r)}`);
    await clear(); await page(600);
    r = await look(`${i}-gone-after`);
    check(r.black === 0 && !r.look.hidden, `${i} no password manager: ${line(r)}`);
    s = await pointShot("nothing to hide");
    check(s.shares[0].black === 0, `${i} point shot with no password manager: black ${pct(s.shares[0].black)}, ring after ${s.ring} ms, saved after ${s.ms} ms`);
    await clear(); await vault("move");
    const m = await boardLook();
    check(!m.image && /could not see the screen: no picture was taken/.test(m.text), `${i} moving all the time: ${m.text.slice(0, 170)}`);
    let kept = files().length, why = "";
    const p = points();
    await p.capture({ x: 400, y: 300, said: "这里", source: "click", early: true }).catch((x) => { why = x.message; });
    check(/no picture was taken/.test(why) && files().length === kept && /no picture was taken/.test(p.missed()), `${i} point shot while it moves: ${files().length - kept} files, ${why.slice(0, 120)}`);
    await clear(); await vault();
    const broken = mac ? guardDarwin(raw, async () => { throw new Error("test: no list"); }) : guarded(raw, { list: async () => ({ before: [], after: [] }) });
    const e = await boardLook({ take: broken });
    check(!e.image && /no picture was taken/.test(e.text), `${i} no list of windows: ${e.text.slice(0, 170)}`);
    const blind = mac ? hiddenShoot(guardDarwin(grabDarwin, async () => { throw new Error("test: no list"); }), drawDarwin) : hiddenShoot(guarded(grabWin32, { list: async () => ({ before: [], after: [] }) }), drawWin32);
    why = ""; kept = files().length;
    await points(blind).capture({ x: 400, y: 300, said: "这里", source: "click" }).catch((x) => { why = x.message; });
    check(/no picture was taken/.test(why) && files().length === kept, `${i} point shot with no list of windows: ${files().length - kept} files`);
    await clear();
  }
} catch (e) { check(false, e.stack); }
const mid = (l) => [...l].sort((a, b) => a - b)[l.length >> 1];
console.log(`one look, median: ${mid(times.before)} ms without the guard, ${mid(times.after)} ms with it; pictures in ${out}`);
for (const [k, l] of Object.entries(shotTimes)) console.log(`point shot, ${k}, median: ring after ${mid(l.map((x) => x[0]))} ms, saved after ${mid(l.map((x) => x[1]))} ms`);
await clear();
if (opt.out) rmSync(bin, { recursive: true, force: true });
console.log(bad ? `${bad} FAILED` : "ALL PASSED");
process.exit(bad ? 1 : 0);
