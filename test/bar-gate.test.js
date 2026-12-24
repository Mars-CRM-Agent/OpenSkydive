import assert from "node:assert/strict";
import test from "node:test";
import { BAR_TOOLS } from "../src/bar/runner.js";
import { pair, sleep, startBridge } from "./pairing-helpers.js";

// The app side of /ui/stream: answers each bar_open as the real app would.
function appAnswers(t, answer = (ev) => ({ bar_session: ev.bar_session, state: "shown", mic: ev.mode === "voice" ? "listening" : "off" })) {
  let seen = 0, stop = false;
  (async () => {
    while (!stop) {
      for (; seen < t.appEvents.length; seen++) {
        const ev = t.appEvents[seen];
        if (ev.type === "bar_open") await t.call("POST", "/ui/bar/state", { body: answer(ev), headers: t.uiHeaders });
      }
      await sleep(10);
    }
  })();
  return () => { stop = true; };
}

// A paired app's GET /events stream; collects events until aborted.
async function listen(t, token) {
  const got = [];
  const ctl = new AbortController();
  const res = await fetch(`${t.base}/events`, { headers: { authorization: `Bearer ${token}` }, signal: ctl.signal });
  (async () => {
    const dec = new TextDecoder();
    try { for await (const c of res.body) for (const m of dec.decode(c).matchAll(/^data: (.*)$/gm)) got.push(JSON.parse(m[1])); } catch { /* closed */ }
  })();
  await sleep(30);
  return { got, close: () => ctl.abort() };
}

const fakeRun = (t, id = "run-1") => ({ id, latest: new Map(), emit: (e) => t.runs.publish(e) });

async function openBar(t, token, body = {}) {
  return t.call("POST", "/ui/command-bar", { token, body: { mode: "text", prefill: "帮我填表", region: "intl", ...body } });
}

test("command bar: opens once in the app, prefill only, region required", async () => {
  const t = await startBridge();
  const stop = appAnswers(t);
  try {
    const { token } = await pair(t);
    const noRegion = await t.call("POST", "/ui/command-bar", { token, body: { mode: "voice" } });
    assert.deepEqual([noRegion.status, noRegion.body.error], [400, "region_required"]);
    const r = await openBar(t, token, { mode: "voice", region: "CN" });
    assert.equal(r.status, 200);
    assert.match(r.body.bar_session, /^bar_[0-9a-f]{16}$/);
    assert.equal(r.body.mic, "listening");
    const open = t.appEvents.filter((e) => e.type === "bar_open");
    assert.equal(open.length, 1);
    assert.equal(open[0].prefill, "帮我填表");
    assert.equal(open[0].region, "CN");
    assert.equal(open[0].send, undefined, "nothing is ever sent for the user");
    t.runs.active = { id: "busy", result: null };
    const busy = await openBar(t, token);
    assert.deepEqual([busy.status, busy.body.error, busy.body.run_id], [409, "run_in_progress", "busy"]);
  } finally { stop(); await t.close(); }
});

test("command bar: missing permission is 423 with the list; no app is 503 / timeout 504", async () => {
  const t = await startBridge();
  const stop = appAnswers(t, (ev) => ({ bar_session: ev.bar_session, error: "permission_needed", missing: ["microphone"] }));
  try {
    const { token } = await pair(t);
    const r = await openBar(t, token, { mode: "voice" });
    assert.deepEqual([r.status, r.body.error, r.body.missing], [423, "permission_needed", ["microphone"]]);
  } finally { stop(); await t.close(); }
  const quiet = await startBridge({ ackMs: 100 });
  try {
    const { token } = await pair(quiet);
    const r = await openBar(quiet, token);
    assert.deepEqual([r.status, r.body.error], [504, "app_timeout"]);
  } finally { await quiet.close(); }
});

test("mainland China: a Google live planner is refused for voice, never silently used", async () => {
  const t = await startBridge();
  t.runs.provider = () => ({ name: "gemini-live", realtime: "gemini-live" });
  const stop = appAnswers(t);
  try {
    const { token } = await pair(t);
    const r = await openBar(t, token, { mode: "voice", region: "CN" });
    assert.deepEqual([r.status, r.body.error], [451, "voice_region_blocked"]);
    assert.equal((await openBar(t, token, { mode: "voice", region: "intl" })).status, 200);
    t.runs.provider = () => ({ name: "mars-live", realtime: "mars-live" });
    assert.equal((await openBar(t, token, { mode: "voice", region: "CN" })).status, 451, "Mars-Live relays Gemini Live");
    t.runs.provider = () => ({ name: "doubao-live", realtime: "doubao" });
    assert.equal((await openBar(t, token, { mode: "voice", region: "CN" })).status, 200, "Doubao is allowed");
  } finally { stop(); await t.close(); }
});

test("gate: every input step waits; reads pass; passwords and settings are never offered", async () => {
  assert.ok(!BAR_TOOLS.has("fill_password") && !BAR_TOOLS.has("change_settings") && BAR_TOOLS.has("click"));
  const t = await startBridge({ approvalMs: 2000 });
  const stop = appAnswers(t);
  try {
    const a = await pair(t);
    const bar = await openBar(t, a.token);
    const session = t.bridge.bars.sessions.get(bar.body.bar_session);
    const ev = await listen(t, a.token);
    const info = { session, pending: new Map() };
    const run = fakeRun(t);
    t.bridge.runner.byRun.set(run.id, info);
    t.bridge.events.own(a.id, run.id);
    assert.equal(await t.bridge.runner.gate(run, info, "observe", { app: "x" }), null);
    const held = t.bridge.runner.gate(run, info, "click", { app: "Notes", element: 3 });
    await sleep(40);
    const approval = ev.got.find((e) => e.type === "approval");
    assert.equal(approval.bar_session, session.id);
    assert.equal(approval.expires_in, 2);
    const ok = await t.call("POST", "/agent/task/approve", { token: a.token, body: { run_id: run.id, approval_id: approval.approval_id, allow: true } });
    assert.equal(ok.status, 200);
    assert.equal(await held, null, "approved: the step runs");
    ev.close();
  } finally { stop(); await t.close(); }
});

test("gate: deny on timeout, on no connection, on disconnect, on revocation, and for another token", async () => {
  const t = await startBridge({ approvalMs: 150 });
  const stop = appAnswers(t);
  try {
    const a = await pair(t), b = await pair(t);
    const bar = await openBar(t, a.token);
    const session = t.bridge.bars.sessions.get(bar.body.bar_session);
    const info = { session, pending: new Map() };
    const run = fakeRun(t);
    t.bridge.runner.byRun.set(run.id, info);
    t.bridge.events.own(a.id, run.id);
    assert.match(await t.bridge.runner.gate(run, info, "click", { app: "Notes" }), /not connected/, "Mars not connected: denied at once");
    let ev = await listen(t, a.token);
    assert.match(await t.bridge.runner.gate(run, info, "type_text", { app: "Notes", text: "hi" }), /no answer in time/, "60 s (here 150 ms) without an answer");
    const held = t.bridge.runner.gate(run, info, "press_key", { app: "Notes", key: "Return" });
    await sleep(40);
    const approval = ev.got.find((e) => e.type === "approval" && e.name === "press_key");
    const other = await t.call("POST", "/agent/task/approve", { token: b.token, body: { run_id: run.id, approval_id: approval.approval_id, allow: true } });
    assert.deepEqual([other.status, other.body.error], [403, "approver_mismatch"], "another pairing cannot approve");
    const tokenless = await t.call("POST", "/agent/task/approve", { body: { run_id: run.id, approval_id: approval.approval_id, allow: true } });
    assert.equal(tokenless.status, 299, "the token-less route goes to the existing tasks, which hold no bar approvals");
    ev.close();
    assert.match(await held, /disconnected/, "the stream closing denies the held step");
    ev = await listen(t, a.token);
    const held2 = t.bridge.runner.gate(run, info, "click", { app: "Notes" });
    await sleep(30);
    await t.call("POST", "/ui/paired/revoke", { body: { id: a.id }, headers: t.uiHeaders });
    assert.match(await held2, /disconnected|revoked/, "revoking ends the stream and denies");
    assert.match(await t.bridge.runner.gate(run, info, "click", { app: "Notes" }), /revoked/);
    ev.close();
  } finally { stop(); await t.close(); }
});

test("paired /events shows only that pairing's runs and bar events", async () => {
  const t = await startBridge();
  const stop = appAnswers(t);
  try {
    const a = await pair(t), b = await pair(t);
    const ea = await listen(t, a.token), eb = await listen(t, b.token);
    const bar = await openBar(t, a.token);
    t.bridge.events.own(a.id, "mine");
    t.runs.publish({ type: "step", run_id: "mine" });
    t.runs.publish({ type: "step", run_id: "someone-else" });
    await sleep(40);
    assert.ok(ea.got.some((e) => e.type === "bar" && e.bar_session === bar.body.bar_session && e.state === "shown"));
    assert.ok(ea.got.some((e) => e.run_id === "mine"));
    assert.ok(!ea.got.some((e) => e.run_id === "someone-else"));
    assert.equal(eb.got.length, 0, "the other pairing sees nothing of it");
    const stopOther = await t.call("POST", "/agent/stop", { token: b.token, body: { run_id: "mine" } });
    assert.equal(stopOther.status, 403, "only its own runs can be stopped");
    ea.close(); eb.close();
  } finally { stop(); await t.close(); }
});

test("bar submit: an unknown or expired bar session is an error, never an ungated run", async () => {
  const t = await startBridge();
  try {
    const r = await t.call("POST", "/ui/bar/submit", { body: { bar_session: "bar_0000000000000000", instruction: "hi" }, headers: t.uiHeaders });
    assert.deepEqual([r.status, r.body.error], [410, "bar_session_expired"]);
    assert.equal(t.runs.active, null);
  } finally { await t.close(); }
});

test("bar runs: refused in mainland China on a Google live planner at submit; a steer on a bar run stays on the bar", async () => {
  const t = await startBridge();
  const stop = appAnswers(t);
  try {
    const { token } = await pair(t);
    const bar = await openBar(t, token, { region: "CN" });
    t.runs.provider = () => ({ name: "gemini-live", realtime: "gemini-live" });
    const r = await t.call("POST", "/ui/bar/submit", { body: { bar_session: bar.body.bar_session, instruction: "打开备忘录" }, headers: t.uiHeaders });
    assert.deepEqual([r.status, r.body.error], [451, "voice_region_blocked"]);
    let continued = null;
    t.bridge.bars.steer = (id) => (id === "bar-run" ? (continued = id, { id: "next" }) : null);
    assert.deepEqual(t.runs.steer("bar-run", "再试一次"), { id: "next" });
    assert.equal(continued, "bar-run");
  } finally { stop(); await t.close(); }
});

test("bar submit: the paired app gets the user's words first, and again on reconnect with Last-Event-ID", async () => {
  const t = await startBridge();
  const stop = appAnswers(t);
  try {
    const a = await pair(t), b = await pair(t);
    const ea = await listen(t, a.token), eb = await listen(t, b.token);
    const bar = await openBar(t, a.token);
    const session = t.bridge.bars.sessions.get(bar.body.bar_session);
    const started = [];
    t.bridge.runner.start = function (s, instruction) { // the gated start without a planner: own + instruction, then a step
      const id = `run-${started.length + 1}`; started.push(id);
      this.events.own(s.owner, id);
      this.runs.publish({ type: "instruction", run_id: id, bar_session: s.id, text: instruction, t: 1 });
      this.runs.publish({ type: "step", run_id: id, app: "Calculator", action: "click" });
      return { id };
    };
    const real = (await import("../src/bar/runner.js")).BarRunner.prototype.start.toString();
    assert.ok(real.indexOf("events.own") < real.indexOf("run.start("), "owned before the run starts, so no first event is lost");
    assert.ok(real.indexOf('type: "instruction"') < real.indexOf("run.start("), "the words go out before the run's own events");
    const r = await t.call("POST", "/ui/bar/submit", { body: { bar_session: session.id, instruction: "打开计算器算 12×34" }, headers: t.uiHeaders });
    assert.equal(r.status, 200);
    await sleep(40);
    const mine = ea.got.filter((e) => e.run_id === "run-1");
    assert.equal(mine[0].type, "instruction");
    assert.deepEqual([mine[0].text, mine[0].bar_session], ["打开计算器算 12×34", session.id]);
    assert.ok(!eb.got.some((e) => e.type === "instruction"), "another pairing never sees the words");
    ea.close();
    // Reconnect after the instruction: Last-Event-ID replays only what came after it.
    const instr = t.runs.events.find((e) => e.type === "instruction");
    const res = await fetch(`${t.base}/events`, { headers: { authorization: `Bearer ${a.token}`, "last-event-id": String(instr.seq - 1) } });
    const reader = res.body.getReader(); let text = "";
    for (let i = 0; i < 3 && !text.includes('"step"'); i++) text += new TextDecoder().decode((await reader.read()).value);
    reader.cancel();
    assert.match(text, /"type":"instruction"/);
    assert.match(text, new RegExp(`id: ${instr.seq}\\n`));
    eb.close();
  } finally { stop(); await t.close(); }
});

test("gate: a step on a secure field never carries the typed text to the approving app", async () => {
  const t = await startBridge({ approvalMs: 2000 });
  const stop = appAnswers(t);
  try {
    const a = await pair(t);
    const bar = await openBar(t, a.token);
    const session = t.bridge.bars.sessions.get(bar.body.bar_session);
    const ev = await listen(t, a.token);
    const info = { session, pending: new Map() };
    const run = fakeRun(t, "run-secure");
    run.latest.set("Safari", "5 secure text field Password");
    t.bridge.runner.byRun.set(run.id, info);
    t.bridge.events.own(a.id, run.id);
    const held = t.bridge.runner.gate(run, info, "type_text", { app: "Safari", element: 5, text: "hunter2" });
    await sleep(40);
    const approval = ev.got.find((e) => e.type === "approval");
    assert.equal(approval.secure_field, true);
    assert.equal(approval.args.text, undefined);
    assert.ok(!JSON.stringify(ev.got).includes("hunter2"));
    await t.call("POST", "/agent/task/approve", { token: a.token, body: { run_id: run.id, approval_id: approval.approval_id, allow: false } });
    assert.match(await held, /not run/);
    ev.close();
  } finally { stop(); await t.close(); }
});

test("gate: a read never starts an app the paired app did not let it open", async () => {
  const t = await startBridge({ approvalMs: 2000 });
  const stop = appAnswers(t);
  try {
    const a = await pair(t);
    const bar = await openBar(t, a.token);
    const session = t.bridge.bars.sessions.get(bar.body.bar_session);
    const ev = await listen(t, a.token);
    const info = { session, pending: new Map() };
    const pids = { Calculator: 42 }, asked = [];
    const x = { op: async (op, args) => { asked.push(`${op} ${args.app}`); return { pid: pids[args.app] ?? 0 }; } };
    const run = { ...fakeRun(t), rt: { engine: { x } } };
    t.bridge.runner.byRun.set(run.id, info);
    t.bridge.events.own(a.id, run.id);
    const answer = async (allow) => {
      await sleep(40);
      const ap = ev.got.filter((e) => e.type === "approval").at(-1);
      await t.call("POST", "/agent/task/approve", { token: a.token, body: { run_id: run.id, approval_id: ap.approval_id, allow } });
      return ap;
    };
    assert.equal(await t.bridge.runner.gate(run, info, "observe", { app: "Calculator" }), null, "running: the read passes");
    const denied = t.bridge.runner.gate(run, info, "open_app", { app: "Settings" });
    await answer(false);
    assert.match(await denied, /not run/);
    const n = ev.got.filter((e) => e.type === "approval").length;
    assert.match(await t.bridge.runner.gate(run, info, "observe", { app: "Settings" }), /not running and opening it was declined/);
    assert.equal(ev.got.filter((e) => e.type === "approval").length, n, "refused without asking again");
    const held = t.bridge.runner.gate(run, info, "wait_for", { app: "Notes", contains: "x" });
    const ap = await answer(true);
    assert.deepEqual([ap.name, ap.args], ["open_app", { app: "Notes" }], "a read of an app that is not running is asked as opening it");
    assert.equal(await held, null);
    assert.equal(await t.bridge.runner.gate(run, info, "observe", { app: "Notes" }), null, "opened once: later reads pass");
    pids.Settings = 7;
    assert.equal(await t.bridge.runner.gate(run, info, "observe", { app: "Settings" }), null, "the user opened it: the read passes");
    assert.ok(asked.every((s) => s.startsWith("pid ")), "only the pid op, which never launches");
    ev.close();
  } finally { stop(); await t.close(); }
});
