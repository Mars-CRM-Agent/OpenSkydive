// Speed switches: the closing-call skip (src/agent/closing.js, readback.js) and merged steps
// (src/agent/merge.js and the combined native actions). Fakes only: no app is driven.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeEarly, installSpeedups, mergeStepsOn, skipClosingOn, withDone } from "../src/agent/closing.js";
import { guardTurns, sensitive, stopAfter, withCombined } from "../src/agent/merge.js";
import { readback } from "../src/agent/native-tools/readback.js";
import { patternPairs, runFiles } from "../src/agent/native-tools/files.js";
import { firstColorTime, isColor, means } from "../src/agent/native-tools/quickfind.js";
import { nativeTools } from "../src/agent/native-tools/index.js";
import { tc } from "./fake-brain.js";
import { FakeExecutor } from "./fake-llm.js";
import { Runtime } from "../src/tools.js";
import { AgentRun } from "../src/agent/loop.js";

const call = (name, args) => tc("c", name, args);
const fakeRun = (extra = {}) => {
  const events = [], pushed = [];
  return { events, pushed, skipClosing: true, stateful: false, stopped: false, inbox: [], id: "r", rt: {}, stats: {},
    verifier: { rejected: null, unchecked: new Map() }, thread: { push: (m) => pushed.push(m) }, emit: (e) => events.push(e),
    finish(ok, text) { this.result = { ok, text }; return this.result; }, ...extra };
};
const proof = (ok) => async () => (ok ? { ok: true, evidence: "read back" } : { ok: false, why: "reads light" });

test("both switches are on by default and off through the config or the environment", () => {
  assert.equal(skipClosingOn({}, {}), true);
  assert.equal(mergeStepsOn({}, {}), true);
  assert.equal(skipClosingOn(undefined, {}), true);
  assert.equal(skipClosingOn({ skipClosingCall: false }, {}), false);
  assert.equal(mergeStepsOn({ mergeSteps: false }, {}), false);
  assert.equal(skipClosingOn({}, { OPENSKYDIVE_SKIP_CLOSING: "0" }), false);
  assert.equal(mergeStepsOn({}, { OPENSKYDIVE_MERGE_STEPS: "0" }), false);
  assert.equal(mergeStepsOn({ mergeSteps: false }, { OPENSKYDIVE_MERGE_STEPS: "1" }), true, "the environment wins");
  const run = { tools: () => [], system: "S", exec() {} };
  installSpeedups(run);
  assert.equal(run.system, "S", "off: the prompt is untouched");
});

test("done_message goes only on native tools with a readback; combined actions only with merged steps", () => {
  const tools = nativeTools("darwin");
  const done = withDone(tools).filter((t) => t.function.parameters.properties.done_message).map((t) => t.function.name).sort();
  assert.deepEqual(done, ["files", "keynote", "numbers", "pages", "quicktime", "reminders", "shortcuts", "system_appearance", "textedit"]);
  const merged = Object.fromEntries(withCombined(tools).map((t) => [t.function.name, t.function.parameters.properties]));
  assert.ok(merged.files.action.enum.includes("rename_all") && merged.files.pattern);
  assert.ok(merged.quicktime.action.enum.includes("find_color") && merged.textedit.open_with);
  assert.ok(!tools.find((t) => t.function.name === "files").function.parameters.properties.pattern, "the plain schema is unchanged");
});

test("a verified last step ends the run with its done_message, without another model call", async () => {
  const run = fakeRun();
  const r = await closeEarly(run, [{ call: call("system_appearance", { mode: "dark", done_message: "Dark Mode is on." }), text: "ok: macOS appearance is now Dark Mode" }], { read: proof(true) });
  assert.deepEqual(r, { ok: true, text: "Dark Mode is on." });
  assert.equal(run.events[0].skipped, true);
  assert.equal(run.stats.closing_skipped, 1);
});

test("no proof, no skip: a failed readback is told to the model and the run goes on", async () => {
  const run = fakeRun();
  assert.equal(await closeEarly(run, [{ call: call("system_appearance", { mode: "dark", done_message: "Done." }), text: "ok: x" }], { read: proof(false) }), null);
  assert.match(run.pushed[0].content, /does not confirm.*reads light/);
  assert.equal(run.result, undefined, "never reported as done");
});

test("the skip never happens without done_message, on a failed call, a pending steer, an unchecked app or a non-native tool", async () => {
  const ok = { call: call("reminders", { action: "add", title: "x", done_message: "Added." }), text: "ok: added" };
  const cases = [
    [fakeRun(), [{ ...ok, call: call("reminders", { action: "add", title: "x" }) }]],
    [fakeRun(), [{ call: call("files", { action: "list", path: "~" }), text: "error: nope" }, ok]],
    [fakeRun({ inbox: ["stop, do it tomorrow"] }), [ok]],
    [fakeRun({ verifier: { rejected: null, unchecked: new Map([["mail", "Mail"]]) } }), [ok]],
    [fakeRun({ verifier: { rejected: "body empty", unchecked: new Map() } }), [ok]],
    [fakeRun(), [{ call: call("click", { app: "Calculator", element: 3, done_message: "Done." }), text: "ok: clicked" }]],
    [fakeRun({ skipClosing: false }), [ok]],
  ];
  for (const [run, results] of cases) assert.equal(await closeEarly(run, results, { read: proof(true) }), null);
});

test("readbacks: values come from the app or the disk, and a mismatch is no proof", async () => {
  const osa = (reply) => async () => reply;
  assert.equal((await readback("system_appearance", { mode: "dark" }, { text: "ok" }, { os: "darwin", run: osa("false") })).ok, false);
  assert.equal((await readback("system_appearance", { mode: "dark" }, { text: "ok" }, { os: "darwin", run: osa("true") })).ok, true);
  assert.equal(await readback("system_appearance", { mode: "toggle" }, { text: "ok" }, { run: osa("true") }), null, "toggle has no known end state");
  assert.equal(await readback("system_appearance", { mode: "dark" }, { text: "error: x" }, { run: osa("true") }), null, "a failed call is never read back");
  assert.equal((await readback("quicktime", { action: "seek", seconds: 12 }, { text: "ok" }, { run: osa("12.01\tfalse") })).ok, true);
  assert.equal((await readback("quicktime", { action: "seek", seconds: 12 }, { text: "ok" }, { run: osa("12.01\ttrue") })).ok, false, "still playing");
  assert.equal((await readback("pages", { text: "Hi Alex\nSee you Friday" }, { text: 'ok: wrote text into Pages document "Untitled 2"' }, { run: osa("Hi Alex\rSee you Friday") })).ok, true);
  assert.equal((await readback("pages", { text: "Hi Alex" }, { text: 'ok: wrote text into Pages document "Untitled 2"' }, { run: osa("") })).ok, false);
  const made = { text: 'ok: added reminder "Call" due 2026-12-24 09:00 in list "OSD Compare"' };
  const reply = "2026 12 24 9 0";
  assert.equal((await readback("reminders", { action: "add", title: "Call", due_date: "2026-12-24", due_time: "9 AM" }, made, { run: osa(reply) })).ok, true);
  assert.equal((await readback("reminders", { action: "add", title: "Call", due_date: "2026-12-24", due_time: "10:00" }, made, { run: osa(reply) })).ok, false);
  assert.equal(await readback("reminders", { action: "add", title: "Call" }, { text: "ok: added" }, { run: osa(reply) }), null, "no list named, no readback");
  assert.equal((await readback("reminders", { action: "add", title: "Call" }, made, { run: osa("") })).ok, false, "not found in that list");
  assert.equal((await readback("numbers", { action: "create_table", rows: [["Region", "Q1"], ["North", "120"]] }, { text: 'ok: created Numbers document "S"' }, { run: osa("Region\tQ1\nNorth\t120.0") })).ok, true);
  assert.equal((await readback("files", { action: "list", path: "~" }, { text: "ok" }, {})), null, "a read-only action is never the end of a task");
});

test("readbacks on disk: TextEdit's saved file and a rename, in a temporary home", async () => {
  const home = mkdtempSync(join(tmpdir(), "osd-rb-"));
  mkdirSync(join(home, "Desktop", "f"), { recursive: true });
  writeFileSync(join(home, "Desktop", "f", "fish.html"), "<h1>Fish facts</h1>");
  const te = (text) => readback("textedit", { action: "write_document", text, save_path: "~/Desktop/f/fish.html" }, { text: "ok" }, { home });
  assert.equal((await te("<h1>Fish facts</h1>")).ok, true);
  assert.equal((await te("<h1>Other</h1>")).ok, false);
  mkdirSync(join(home, "photos"));
  for (const n of ["b.png", "a.jpg"]) writeFileSync(join(home, "photos", n), "x");
  const out = await runFiles({ action: "rename_all", path: "photos", pattern: "trip-{n}" }, { home });
  assert.deepEqual(out.renamed, [{ from: "a.jpg", to: "trip-1.jpg" }, { from: "b.png", to: "trip-2.png" }]);
  assert.equal((await readback("files", { action: "rename_all", path: "photos" }, out, { home })).ok, true);
  assert.equal((await readback("files", { action: "rename", path: "photos", renames: [{ from: "x.jpg", to: "y.jpg" }] }, { text: "ok" }, { home })).ok, false);
  assert.ok(patternPairs(join(home, "photos"), { pattern: "no-number" }).error);
});

test("rename_all with one locked file renames nothing and says so (macOS file flags)", { skip: process.platform !== "darwin" }, async () => {
  const { execFileSync } = await import("node:child_process");
  const home = mkdtempSync(join(tmpdir(), "osd-lock-"));
  mkdirSync(join(home, "p"));
  for (const n of ["a.jpg", "b.jpg", "c.png"]) writeFileSync(join(home, "p", n), n);
  execFileSync("chflags", ["uchg", join(home, "p", "b.jpg")]);
  try {
    const out = await runFiles({ action: "rename_all", path: "p", pattern: "day-{n}" }, { home });
    assert.match(out.text, /^error: rename failed/);
    const { readdirSync } = await import("node:fs");
    assert.deepEqual(readdirSync(join(home, "p")).sort(), ["a.jpg", "b.jpg", "c.png"], "the files renamed before the locked one are put back");
    assert.equal(out.renamed, undefined, "no readback data for a failed rename");
  } finally { execFileSync("chflags", ["nouchg", join(home, "p", "b.jpg")]); }
});

test("find_color: the first frame of the colour, refined at 60 fps", async () => {
  const frame = (rgb) => Buffer.from(Array(64).fill(rgb).flat());
  assert.deepEqual(means(frame([200, 10, 10])).map((m) => m.map(Math.round)), [[200, 10, 10]]);
  assert.equal(isColor("red", [200, 10, 10]), true);
  assert.equal(isColor("red", [200, 150, 150]), false, "pink is not red");
  // A movie that turns red at 12.05 s: coarse frames every 0.1 s, fine frames every 1/60 s.
  const frames = async (start, span, fps) => Buffer.concat(Array.from({ length: Math.round(span * fps) }, (_, i) => frame(start + i / fps >= 12.05 ? [220, 0, 0] : [0, 0, 0])));
  const t = await firstColorTime("red", { start: 0, end: 20, frames });
  assert.ok(t >= 12.05 && t < 12.05 + 1 / 60 + 1e-9, `found ${t}`);
  assert.equal(await firstColorTime("green", { start: 0, end: 20, frames }), null);
});

test("merged steps: a failed step, a new dialog or another front window stops the rest of the turn", () => {
  assert.match(stopAfter({ text: "failed: no such element" }, ""), /failed/);
  assert.match(stopAfter({ text: "ok", state: "0 standard window Mail\n 4 sheet Save" }, "0 standard window Mail"), /dialog/);
  assert.match(stopAfter({ text: "ok", state: "0 standard window Inbox" }, "0 standard window Draft"), /front window/);
  assert.equal(stopAfter({ text: "ok", state: "0 standard window Draft\n 5 text To" }, "0 standard window Draft"), null);
});

test("merged steps: send, pay, delete or quit never runs behind other steps, and keeps its own turn", async () => {
  const latest = new Map([["Mail", "0 standard window Draft\n 12 button Send\n 13 button Format"]]);
  assert.equal(sensitive("click", { app: "Mail", element: 12 }, latest), true);
  assert.equal(sensitive("click", { app: "Mail", element: 13 }, latest), false);
  assert.equal(sensitive("click", { app: "Shop", description: "Pay now" }), true);
  assert.equal(sensitive("press_key", { app: "Mail", key: "Return" }), true);
  assert.equal(sensitive("quit_app", { app: "Safari" }), true);
  assert.equal(sensitive("reminders", { action: "add" }), false);

  const ran = [];
  const run = { latest, exec: async (c) => { ran.push(c.function.name + JSON.stringify(JSON.parse(c.function.arguments).element ?? "")); return { call: c, text: "ok" }; } };
  guardTurns(run);
  const turn1 = new AbortController().signal;
  await run.exec(call("type_text", { app: "Mail", text: "Hi" }), turn1);
  const sent = await run.exec(call("click", { app: "Mail", element: 12 }), turn1);
  assert.match(sent.text, /^cancelled: .*never runs behind other steps/);
  const after = await run.exec(call("click", { app: "Mail", element: 13 }), turn1);
  assert.match(after.text, /^cancelled/, "the rest of the turn waits for a new look");
  const turn2 = new AbortController().signal;
  assert.equal((await run.exec(call("click", { app: "Mail", element: 12 }), turn2)).text, "ok", "alone in its turn it runs");
  assert.deepEqual(ran, ["type_text\"\"", "click12"]);
});

test("in a run: switched on, the prompt and schemas carry both features, and a read-only call never ends the run", async () => {
  const { AgentRun } = await import("../src/agent/loop.js");
  const { Engine } = await import("../src/engine.js");
  const { FakeExecutor } = await import("./fake-llm.js");
  const { ScriptBrain } = await import("./fake-brain.js");
  const brain = new ScriptBrain([{ calls: [tc("l", "files", { action: "list", path: "~", done_message: "Listed." })] }, { text: "Your home folder is listed." }]);
  const rt = { run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} };
  const run = new AgentRun({ id: "r", instruction: "List the files in my home folder, then rename them to trip-1 onward.", brain, rt, emit: () => {}, verify: false });
  Object.assign(run, { skipClosing: true, mergeSteps: true });
  const r = await run.start();
  assert.equal(r.text, "Your home folder is listed.");
  assert.equal(brain.requests.length, 2, "a list has no readback: the model still answers");
  const sys = brain.requests[0].messages[0].content;
  assert.match(sys, /done_message/);
  assert.match(sys, /rename_all/);
});

// A brain that keeps each request whole (system prompt, messages, full tool schemas), as it would go out.
class KeepBrain {
  constructor(replies) { this.replies = replies; this.sent = []; }
  async turn({ messages, tools, onToolCall }) {
    this.sent.push(JSON.stringify({ messages, tools }).replace(/\(\d+ ms\)/g, "(N ms)")); // tool timings vary run to run
    const r = this.replies[Math.min(this.sent.length - 1, this.replies.length - 1)];
    for (const c of r.calls ?? []) onToolCall?.(c);
    return { text: r.text ?? "", toolCalls: r.calls ?? [], ms: 1, firstTokenMs: 1 };
  }
}
async function requestsFor(instruction, replies, on) {
  const brain = new KeepBrain(replies);
  const rt = new Runtime({ pollMs: 5 }, { executor: Object.assign(new FakeExecutor(), { async reset() {} }), vision: {}, log() {} });
  const run = new AgentRun({ id: "r", instruction, brain, rt, emit() {}, verify: false });
  Object.assign(run, { skipClosing: on, mergeSteps: on });
  await run.start();
  return brain.sent;
}

test("a request with no native tool is byte for byte the same with both switches on as with both off", async () => {
  const replies = [{ calls: [tc("k", "press_key", { app: "Calculator", keys: ["Up", "Left", "Down", "Right"] })] }, { text: "Played." }];
  const ins = "Play 2048: press up, left, down, right five times.";
  const off = await requestsFor(ins, replies, false), on = await requestsFor(ins, replies, true);
  assert.equal(off.length, 2);
  assert.deepEqual(on, off);
  assert.doesNotMatch(on.join(""), /done_message|in one turn/);
});

test("with a native tool the request carries only the notes and schemas that tool can use", async () => {
  const [dark] = await requestsFor("Turn on dark mode.", [{ text: "Done." }], true);
  assert.match(dark, /done_message/);
  assert.match(dark, /Never set done_message while anything is left to do, check or read/, "the false-done rule stays");
  assert.match(dark, /in one turn, in order/);
  assert.doesNotMatch(dark, /rename_all|find_color|open_with/, "no combined action of a tool this request lacks");
  const [rename] = await requestsFor("Rename the photos in the trip folder to trip-1, trip-2 and so on.", [{ text: "Done." }], true);
  assert.match(rename, /files rename_all renames/);
  assert.doesNotMatch(rename, /find_color|open_with/);
  const [plain] = await requestsFor("Turn on dark mode.", [{ text: "Done." }], false);
  assert.doesNotMatch(plain, /done_message|in one turn/, "off: nothing added");
});
