// The verdict's states with two documents of one app (src/agent/verify.js, src/agent/otherwins.js): one state per app
// whatever name a call gives it, BEFORE of the window NOW shows, and a click that chose another window kept as no change.
// The run below is the Windows two-docs take of 2026-12-30: an earlier task wrote 苹果 in steer-sa, this one chose
// steer-sb, wrote 橙子 there with the app named "winword.exe", and its verdict said 苹果 was gone from steer-sb.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Verifier } from "../src/agent/verify.js";
import { withBefore } from "../src/agent/otherwins.js";

const doc = (title, text) => `Window: "${title}", App: Word.\n0 standard window ${title}\n\t1 document Value: ${text}`;
const call = (name, args) => ({ function: { name, arguments: JSON.stringify(args) } });
const step = (name, args, state) => ({ call: call(name, args), text: "ok", app: args.app, state });

test("two names of one app keep one state, whose BEFORE is the window NOW shows", () => {
  const v = new Verifier();
  v.note([step("observe", { app: "Word" }, doc("steer-sa - Word", "第一行 ¶ 苹果"))]);
  v.note([step("click", { app: "Word", element: 60 }, doc("steer-sb - Word", "第一行"))]); // the row of steer-sb
  v.note([step("type_text", { app: "winword.exe", text: "\n橙子" }, doc("steer-sb - Word", "第一行 ¶ 橙子"))]);
  assert.deepEqual([...v.states.keys()], ["word"]);
  const s = withBefore(v.states.get("word"));
  assert.match(s.now.state, /橙子/);
  assert.match(s.before.state, /steer-sb - Word[\s\S]*Value: 第一行$/);
  assert.equal(v.windows.has("word", "steer-sb - Word"), true);
  assert.equal(v.windows.has("word", "steer-sa - Word"), false, "choosing steer-sb changed nothing in steer-sa");
});

test("a window first seen after the run changed it has no BEFORE; one app's own window keeps its BEFORE", () => {
  const v = new Verifier();
  v.note([step("observe", { app: "Word" }, doc("steer-sa - Word", "第一行"))]);
  v.note([step("type_text", { app: "Word", text: "x" }, doc("steer-sa - Word", "第一行x"))]);
  assert.match(withBefore(v.states.get("word")).before.state, /Value: 第一行$/);
  v.note([step("press_key", { app: "Word", key: "ctrl+F6" }, doc("steer-sb - Word", "第一行"))]);
  assert.equal(withBefore(v.states.get("word")).before, null, "steer-sb was first read after a key the run pressed");
});

test("the other changed window is shown to the verdict with its own BEFORE", async () => {
  const v = new Verifier();
  v.note([step("observe", { app: "Word" }, doc("steer-sa - Word", "第一行 ¶ 苹果"))]);
  v.note([step("type_text", { app: "Word", text: "\n橙子" }, doc("steer-sa - Word", "第一行 ¶ 苹果 ¶ 橙子"))]);
  v.note([step("click", { app: "Word", element: 60 }, doc("steer-sb - Word", "第一行"))]);
  v.note([step("type_text", { app: "Word", text: "\n橙子" }, doc("steer-sb - Word", "第一行 ¶ 橙子"))]);
  await v.windows.fill(v.states, async (app, title) => ({ state: doc(title, "第一行 ¶ 苹果") }));
  const now = v.states.get("word").now.state;
  assert.match(now, /"steer-sa - Word" \(text only[^\n]*\n[^\n]*\n[^\n]*\n\t1 document Value: 第一行 ¶ 苹果\nThe same window BEFORE the work:\n[\s\S]*第一行 ¶ 苹果/);
});
