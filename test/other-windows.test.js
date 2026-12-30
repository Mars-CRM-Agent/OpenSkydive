// The check reads the other windows of an app a run changed (src/agent/otherwins.js) and observe reads a window by
// title for that (src/screentext.js). Two TextEdit documents: the run wrote in steer-sb, then in steer-sa, which the
// app now shows in front; the verdict must see both.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ChangedWindows, windowOf } from "../src/agent/otherwins.js";
import { observeApp } from "../src/screentext.js";

const doc = (title, text) => `Window: "${title}", App: TextEdit.\n0 standard window ${title}\n\t1 text Value: ${text}\n2 menu bar`;

test("the header names the window a state is of", () => {
  assert.equal(windowOf(doc("steer-sb.txt", "x")), "steer-sb.txt");
  assert.equal(windowOf("no header"), null);
});

test("a verdict sees every window the run changed, the ones behind read by title", async () => {
  const w = new ChangedWindows();
  w.note("textedit", doc("steer-sb.txt", "第一行 橙子"));
  w.note("textedit", doc("steer-sa.txt", "第一行 苹果"));
  const states = new Map([["textedit", { app: "TextEdit", now: { state: doc("steer-sa.txt", "第一行 苹果") } }]]);
  const asked = [];
  const look = async (app, title) => { asked.push([app, title]); return { state: doc(title, "第一行 橙子") }; };
  await w.fill(states, look);
  assert.deepEqual(asked, [["TextEdit", "steer-sb.txt"]]);
  const now = states.get("textedit").now.state;
  assert.match(now, /苹果/);
  assert.match(now, /Another window of TextEdit that this run changed, "steer-sb\.txt" \(text only, no screenshot; ¶ marks a paragraph break\):\nWindow: "steer-sb\.txt"[\s\S]*橙子/);
  await w.fill(states, look); // read once per state
  assert.equal(asked.length, 1);
});

test("a window that cannot be read is not checked, never missing", async () => {
  const w = new ChangedWindows();
  w.note("textedit", doc("steer-sb.txt", "x"));
  const states = new Map([["textedit", { app: "TextEdit", now: { state: doc("steer-sa.txt", "y") } }]]);
  await w.fill(states, async () => { throw new Error("TextEdit has no window titled \"steer-sb.txt\""); });
  assert.match(states.get("textedit").now.state, /"steer-sb\.txt", could not be read: say it is not checked, not that it is missing/);
});

test("observe reads a window by title as text only, where the executor can", async () => {
  const calls = [];
  const x = { readsWindows: true, ax: async (app, full, window) => { calls.push([app, window]); return doc(window, "橙子"); }, frame: async () => { throw new Error("no frame"); } };
  const r = await observeApp(x, { app: "TextEdit", window: "steer-sb.txt", screenshot: true });
  assert.deepEqual(calls, [["TextEdit", "steer-sb.txt"]]);
  assert.equal(r.png, null);
  assert.match(r.text, /橙子/);
  await assert.rejects(observeApp({ ax: async () => "" }, { app: "TextEdit", window: "steer-sb.txt" }), /reads only the window TextEdit shows in front/);
});

test("Windows: the other windows of the app's kind are rows; a click binds that window, the app stays behind", async () => {
  const { WindowRows, axRead } = await import("../src/executor/native/winrows.js");
  const reply = { text: 'Window: "steer-sa.docx - Word", App: winword.exe.\n0 window steer-sa.docx - Word\n\t1 document Value: 第一行\n\t7 button Save', bound: { window: 11, pid: 5 },
    windows: [{ window: 11, pid: 5, title: "steer-sa.docx - Word" }, { window: 22, pid: 5, title: "steer-sb.docx - Word" }] };
  const rows = new WindowRows();
  const text = rows.add("Word", reply);
  assert.match(text, /\n8 standard window steer-sa\.docx - Word, Help: the window of Word shown above, where reads and input go now; a click chooses it for typing and keys/);
  assert.match(text, /\n9 standard window steer-sb\.docx - Word, Help: another window of Word, behind the one above; a click makes it the window reads and input go to/);
  const learned = [];
  const bindings = { learn: (app, r) => learned.push([app, r.bound]) };
  assert.equal(rows.pick(bindings, "Word", 7), null); // an element of the document, not a row
  assert.equal(rows.pick(bindings, "Word", 9), 'ok: reads and input now go to the window "steer-sb.docx - Word"');
  assert.deepEqual(learned, [["Word", { window: 22, pid: 5, title: "steer-sb.docx - Word" }]]);
  // A read by title keeps the last dump and its rows.
  const ops = [];
  const x = { winRows: rows, dumps: new Map(), captureIds: new Map(), op: async (op, a) => { ops.push(a); return a.window ? { text: "other" } : reply; } };
  assert.equal(await axRead(x, "Word", true, "steer-sb.docx - Word"), "other");
  assert.equal(x.dumps.size, 0);
  assert.match(await axRead(x, "Word", true), /9 standard window steer-sb/);
  assert.deepEqual(ops.map((a) => a.window ?? null), ["steer-sb.docx - Word", null]);
});
