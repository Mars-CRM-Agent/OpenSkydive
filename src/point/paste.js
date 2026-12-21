// The visible forward (target "app", docs/point-shots.md): the app the user named comes to the front,
// its input box gets the marked image(s) and the words through the clipboard, and the user watches it
// happen. Nothing is sent: pressing Return stays with the user. This is the one point-shot path that
// takes the focus and the clipboard, so it runs only when the user asked for it; the clipboard comes
// back afterwards, and every key is posted only while the app is still the front app.
import { execFile } from "node:child_process";
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { bringUp } from "../executor/pen.js";
import { parseKey } from "../executor/front-input.js";
import { pasteWin32 } from "./paste-win32.js";

const MAX_IMAGES = 4;

// What goes into the input box: the newest marks' images (oldest first) and the words.
export function pasteParts(b, message) {
  const images = b.marks.slice(-MAX_IMAGES).map((m) => m.marked);
  const text = String(message || b.request || b.marks.at(-1)?.said || "").trim();
  return { images, text };
}

const JXA = `ObjC.import('AppKit'); ObjC.import('CoreGraphics');
function run(argv) {
  const a = JSON.parse(argv[0]), pid = a.pid;
  const src = $.CGEventSourceCreate($.kCGEventSourceStateHIDSystemState);
  const must = () => { const f = $.NSWorkspace.sharedWorkspace.frontmostApplication; if (f.processIdentifier !== pid) throw new Error('front-lost:' + ObjC.unwrap(f.localizedName) + ':'); };
  const key = (code, flags) => {
    const d = $.CGEventCreateKeyboardEvent(src, code, true), u = $.CGEventCreateKeyboardEvent(src, code, false);
    $.CGEventSetFlags(d, flags); $.CGEventSetFlags(u, flags);
    must(); $.CGEventPost($.kCGHIDEventTap, d); delay(0.03); $.CGEventPost($.kCGHIDEventTap, u); delay(0.06);
  };
  const pb = $.NSPasteboard.generalPasteboard; const saved = [];
  const items = pb.pasteboardItems;
  for (let i = 0; i < (items.isNil() ? 0 : items.count); i++) {
    const it = items.objectAtIndex(i), types = it.types, kept = [];
    for (let j = 0; j < types.count; j++) { const t = types.objectAtIndex(j), d = it.dataForType(t); if (!d.isNil()) kept.push([t, d]); }
    saved.push(kept);
  }
  let pasted = 0;
  try {
    for (const [c, f] of a.keys) { key(c, f); delay(0.35); }
    for (const path of a.images) {
      const img = $.NSImage.alloc.initWithContentsOfFile(path);
      if (img.isNil()) throw new Error('unreadable image ' + path);
      pb.clearContents; pb.writeObjects($.NSArray.arrayWithObject(img)); delay(0.15);
      key(9, 0x100000); delay(a.settle); pasted++;
    }
    if (a.text) { pb.clearContents; pb.setStringForType($(a.text), $.NSPasteboardTypeString); delay(0.15); key(9, 0x100000); delay(0.5); }
    // A web app (DeepSeek, Doubao) uploads a pasted image before it can send: wait, press Return, and
    // once more later in case the first Return came while the upload was still running.
    if (a.send) { delay(a.sendDelay); key(36, 0); delay(a.sendDelay); key(36, 0); }
  } finally {
    pb.clearContents;
    if (saved.length) {
      const out = $.NSMutableArray.array;
      for (const kept of saved) { const it = $.NSPasteboardItem.alloc.init; for (const [t, d] of kept) it.setDataForType(d, t); out.addObject(it); }
      pb.writeObjects(out);
    }
  }
  return JSON.stringify({ images: pasted, text: !!a.text, sent: !!a.send });
}`;

const osa = (arg) => new Promise((ok, fail) => execFile("/usr/bin/osascript", ["-l", "JavaScript", "-e", JXA, JSON.stringify(arg)], { timeout: 60000 },
  (e, out, err) => (e ? fail(new Error(String(err || e.message).trim())) : ok(String(out).trim()))));

// Speech splits and re-cases app names ("Mars Data AI", "deepseek harness"): when no app has the name
// as said, the one installed app whose name matches it without spaces, dashes and case is used.
const squash = (s) => String(s ?? "").toLowerCase().replace(/\.app$/, "").replace(/[\s_\-·.]+/g, "");
export function looseAppName(app, dirs = ["/Applications", join(homedir(), "Applications")], list = (d) => readdirSync(d)) {
  const want = squash(app);
  if (!want) return null;
  const hits = new Set();
  for (const d of dirs) {
    let names = [];
    try { names = list(d); } catch { continue; }
    for (const n of names) if (n.endsWith(".app") && squash(n) === want) hits.add(n.slice(0, -4));
  }
  return hits.size === 1 ? [...hits][0] : null;
}

export async function pasteDarwin({ app, images, text, keys = [], send = false }, { up = bringUp, post = osa, retryMs = 2000, loose = looseAppName } = {}) {
  app = loose(app) ?? app;
  // An app that was not running opens slower than bringUp waits: one more try once it is up.
  const frame = await up(app).catch(async (e) => {
    if (!/did not come to the front/.test(e.message)) throw e;
    await new Promise((ok) => setTimeout(ok, retryMs));
    return up(app);
  });
  if (!frame?.pid) throw new Error(`${app} did not come to the front; nothing was pasted`);
  try {
    return JSON.parse(await post({ pid: frame.pid, images, text, keys: keys.map(parseKey), settle: 1.2, send, sendDelay: 2.5 }));
  } catch (e) {
    const lost = /front-lost:([^:]*):/.exec(e.message);
    if (lost) throw new Error(`another app (${lost[1] || "?"}) took the front; the paste into ${app} stopped`);
    throw e;
  }
}

// Pastes a batch into `app` (as the user named it). keys: from point.forward.apps[app].keys.
// send: press Return afterwards, only when the user asked for it to be sent ("发给 DeepSeek，让它开始做").
export async function sendToApp(b, { app, message, keys = [], send = false, os = process.platform, darwin = pasteDarwin, win32 = pasteWin32 } = {}) {
  if (!app) throw new Error("no app: give `to`, the app whose input box gets the shots (ChatGPT, Claude, Antigravity, Orca)");
  if (!b.marks.length) throw new Error("the batch has no shots");
  const parts = pasteParts(b, message);
  const paste = os === "darwin" ? darwin : os === "win32" ? win32 : null;
  if (!paste) throw new Error(`pasting into an app is not available on ${os}`);
  const r = await paste({ app, keys, send, ...parts });
  return { target: "app", to: app, reply: `pasted ${r.images} image(s)${r.text ? " and the words" : ""} into ${app}; ${r.sent ? "sent with Return" : "not sent"}` };
}
