import { test } from "node:test";
import assert from "node:assert/strict";
import { Verifier } from "../src/agent/verify.js";

const r = (name, text = "ok", args = {}) => ({ call: { function: { name, arguments: JSON.stringify(args) } }, text });
const tools = [{ function: { name: "observe" } }, { function: { name: "mark_screen" } }];

test("an answer that claims a mark no tool made goes back once; a backed claim stands", async () => {
  const v = new Verifier({ said: () => ["把回复标出来"] });
  v.note([r("observe", "ok: state of Notes follows", { app: "Notes" })]);
  const back = await v.review(tools, null, "已经重新标注了，这次对吗？");
  assert.match(back.push, /no mark_screen or draw call succeeded/);
  assert.equal(await v.review(tools, null, "已经重新标注了，这次对吗？"), null, "asked once");
  const w = new Verifier({ said: () => ["把回复标出来"] });
  w.note([r("mark_screen", "ok: a red box is shown")]);
  assert.equal(await w.review(tools, null, "已标出回复。"), null);
});

test("a failed tool backs no claim; an app opened while the user spoke counts as opened", async () => {
  const v = new Verifier({ said: () => ["换成男声"] });
  v.note([r("change_settings", "error: unknown voice")]);
  assert.ok((await v.review(tools, null, "已为您换成男声。"))?.push);
  const e = new Verifier({ said: () => ["打开计算器"], early: "Calculator" });
  assert.equal(e.okNow().has("open_app"), true);
});
