// The act-first gate of live planners (verify.js): an answer from a run that opened or looked at an app but
// acted in none goes back once, asking for the task in the app; acting first, or a second answer, stands.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Verifier, ACT_FIRST } from "../src/agent/verify.js";

const tools = [{ function: { name: "observe" } }];
const result = (name, app, text = "ok") => ({ call: { function: { name, arguments: JSON.stringify({ app }) } }, text });

test("a live run that only opened Calculator is sent back once to do the task there", async () => {
  const v = new Verifier({ actFirst: true });
  v.note([result("open_app", "Calculator")]);
  assert.deepEqual(await v.review(tools, null, "1,048,576"), { push: ACT_FIRST('"Calculator"') });
  assert.equal(await v.review(tools, null, "It only asked to open it."), null, "asked once per run");
});

test("a run that only observed counts too; acting in the app lets the answer go to the usual checks", async () => {
  const v = new Verifier({ actFirst: true });
  v.note([result("observe", "Calculator")]);
  assert.ok((await v.review(tools, null, "1,048,576"))?.push?.startsWith("You opened or looked at"));
  const acted = new Verifier({ actFirst: true });
  acted.note([result("open_app", "Calculator"), result("type_text", "Calculator"), result("observe", "Calculator")]);
  assert.equal(await acted.review(tools, null, "1,048,576"), null);
});

test("chat planners keep the old behaviour", async () => {
  const v = new Verifier();
  v.note([result("open_app", "Calculator")]);
  assert.equal(await v.review(tools, null, "1,048,576"), null);
});

test("a question about the screen is answered by looking: it is not sent back to act", async () => {
  const ask = async (...said) => { const v = new Verifier({ actFirst: true, said: () => said }); v.note([result("observe", "Zorka")]); return (await v.review(tools, null, "Zorka is in front."))?.push ?? null; };
  assert.equal(await ask("现在屏幕上是什么？"), null);
  assert.match(await ask("打开 Zorka 算一下", "现在屏幕上是什么？"), /^You opened or looked at/);
});
