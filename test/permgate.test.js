import { test } from "node:test";
import assert from "node:assert/strict";
import { permissionGap, assertCanRun, PermissionError } from "../src/agent/permgate.js";

const mac = { name: "darwin" };
// A helper client whose health answers come from `answers` in turn; restart counts helper restarts.
function helper(answers, { restart = true } = {}) {
  const c = { asked: 0, restarts: 0 };
  c.call = async (op) => { assert.equal(op, "health"); const a = answers[Math.min(c.asked++, answers.length - 1)]; if (a instanceof Error) throw a; return a; };
  c.open = async () => ({});
  c.restartForScreenGrant = async () => { c.restarts++; return restart; };
  return c;
}

test("permissionGap names what the helper lacks", async () => {
  assert.deepEqual(await permissionGap(helper([{ accessibility: false, screenRecording: false }], { restart: false }), mac), ["accessibility", "screen-recording"]);
  assert.equal(await permissionGap(helper([{ accessibility: true, screenRecording: true }]), mac), null);
});

test("a helper started before the Screen Recording grant is restarted once and asked again", async () => {
  const c = helper([{ accessibility: true, screenRecording: false }, { accessibility: true, screenRecording: true }]);
  assert.equal(await permissionGap(c, mac), null);
  assert.equal(c.restarts, 1);
  assert.equal(c.asked, 2);
});

test("no answer, no helper or Windows never blocks a run", async () => {
  assert.equal(await permissionGap(helper([new Error("timed out")]), mac), null);
  assert.equal(await permissionGap(undefined, mac), null);
  assert.equal(await permissionGap(helper([{ accessibility: false }]), { name: "win32" }), null);
});

function runs({ planner, delegates = false, health }) {
  return {
    rt: { cfg: { providers: [], agent: {} }, executor: { client: helper([health], { restart: false }) } },
    channel: { delegates: () => delegates },
    provider: () => ({ name: planner }),
  };
}

test("assertCanRun refuses a hosted run without the approvals, with code permission and status 409", async () => {
  await assert.rejects(assertCanRun(runs({ planner: "openskydive-cloud", health: { accessibility: false, screenRecording: true } }), undefined, mac), (e) => {
    assert.ok(e instanceof PermissionError);
    assert.equal(e.status, 409);
    assert.deepEqual(e.extra, { code: "permission", missing: ["accessibility"] });
    assert.match(e.message, /Accessibility/);
    return true;
  });
});

test("assertCanRun lets local planners and runs an MCP agent decides through", async () => {
  const bad = { accessibility: false, screenRecording: false };
  await assertCanRun(runs({ planner: "local-qwen4", health: bad }), undefined, mac);
  await assertCanRun(runs({ planner: "openskydive-cloud", delegates: true, health: bad }), undefined, mac);
  await assertCanRun(runs({ planner: "openskydive-cloud", health: { accessibility: true, screenRecording: true } }), undefined, mac);
});

test("assertCanRun lets a switch through without the approvals: the service applies it with no model or app", async () => {
  const bad = { accessibility: false, screenRecording: false };
  for (const t of ["切回自动", "现在用的是什么模式？", "帮我切换一下那个 MCP 模式，接那个 Claude Code。"]) {
    assert.equal(await assertCanRun(runs({ planner: "openskydive-cloud", health: bad }), undefined, mac, t), null, t);
  }
  await assert.rejects(assertCanRun(runs({ planner: "openskydive-cloud", health: bad }), undefined, mac, "打开计算器"), PermissionError);
});
