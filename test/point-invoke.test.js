// Marking on request (src/point/invoke.js): the shared sentences and sessions, and the service's own shot.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MarkSession, bareMarkCommand, markIntent } from "../src/point/invoke.js";
import { wantsShot, withPointShots } from "../src/point/context.js";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/mark-intent.json", import.meta.url), "utf8"));

test("intent: asking, stopping and only mentioning marking", () => {
  for (const c of fixture.intent) {
    assert.equal(markIntent(c.text), c.intent, `intent of ${c.text}`);
    assert.equal(bareMarkCommand(c.text), c.bare, `bare ${c.text}`);
  }
});

// Runs one fixture session; returns {shots, delivered, armed, cleared}.
function runSession(s, session = new MarkSession()) {
  let shots = 0, take = 0, cleared = false;
  const delivered = [];
  for (const step of s.steps) {
    if (step.heard != null) { const r = session.heard(step.heard, { words: s.words }); if (r.shoot) { shots++; take++; } if (r.clear) cleared = true; }
    if (step.click) for (let i = 0; i < step.click; i++) if (session.click({ clicks: s.clicks })) { shots++; take++; }
    if (step.end != null) { delivered.push(session.end(step.end, { shots: take })); take = 0; }
    if (step.stop) session.stop();
  }
  return { shots, delivered, armed: session.armed, cleared };
}

test("sessions: no marks until asked, marks while asked, none after", () => {
  for (const s of fixture.sessions) {
    const r = runSession(s);
    assert.equal(r.shots, s.shots, `${s.name}: shots`);
    assert.deepEqual(r.delivered, s.delivered, `${s.name}: delivered`);
    assert.equal(r.armed, s.armed, `${s.name}: armed`);
    if (s.cleared) assert.equal(r.cleared, true, `${s.name}: cleared`);
  }
});

test("service: pointing words alone take no shot; asking to mark or to send does", async () => {
  for (const t of ["我要把这个效果加到我们的产品当中", "这里的配色不好看", "move this here", "标注功能有问题，这里"]) assert.equal(wantsShot(t), false, t);
  for (const t of ["把这个发给测试 bot", "圈一下这里", "截图标注这个", "mark this", "send this to QA"]) assert.equal(wantsShot(t), true, t);
  const calls = [];
  const points = {
    queue: Promise.resolve(),
    cfg: { forward: { mode: "background" } },
    capture: async (a) => { calls.push(a); return { batch: "b1" }; },
    describe: (batch) => ({ batch, dir: "/tmp/b1", marks: [{ n: 1, x: 1, y: 2, marked: "/tmp/b1/01-marked.png" }] }),
  };
  const ctx = { pointer: { x: 1, y: 2 }, app_name: "Notes" };
  assert.equal(await withPointShots(points, "这个是什么意思", ctx), ctx);
  assert.equal(calls.length, 0);
  const sent = await withPointShots(points, "把这个发给测试 bot", ctx);
  assert.equal(calls.length, 1);
  assert.equal(sent.point.batch, "b1");
});
