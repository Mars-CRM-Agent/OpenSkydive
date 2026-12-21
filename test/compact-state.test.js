import { test } from "node:test";
import assert from "node:assert/strict";
import { compactState, cleanLine, RUN_MIN } from "../src/agent/compact-state.js";
import { record } from "../src/agent/record.js";
import { Thread } from "../src/agent/thread.js";

// A Calculator-like tree: a history list of many same-shape rows, then the keypad.
function calculator(rows) {
  const lines = ['Window: "Calculator", App: Calculator.', "0 standard window Calculator", "\t1 list ID: HistoryView"];
  let i = 2;
  for (let r = 0; r < rows; r++) {
    lines.push(`\t\t${i++} outline row`, `\t\t\t${i++} cell`, `\t\t\t\t${i++} text Help: ${r}×2, ID: InputRecord, Value: \u200e${r}\u200e×\u200e2`);
  }
  lines.push(`\t${i++} button Description: 7, ID: Seven`, `\t${i++} button Equals`);
  return lines.join("\n");
}

test("a long run of same-shape rows keeps its first and last rows and says which indices it hid", () => {
  const out = compactState(calculator(40));
  assert.match(out, /… 35 more rows like these \(elements 11–115\) not shown/);
  assert.match(out, /\t2 outline row/); // first row kept
  assert.match(out, /\t119 outline row/); // last row kept, index unchanged
  assert.match(out, /button Description: 7, ID: Seven/); // the keypad after the list is kept
  assert.ok(out.length < calculator(40).length / 3);
});

test("a short run is left whole, and the indices of every kept line are the tree's own", () => {
  const src = calculator(RUN_MIN - 1);
  const out = compactState(src);
  assert.doesNotMatch(out, /more rows like these/);
  const idx = (s) => s.split("\n").map((l) => /^\t*(\d+) /.exec(l)?.[1]).filter(Boolean);
  assert.deepEqual(idx(out), idx(src));
});

test("bidi marks go, and a Help that repeats the Value is dropped", () => {
  assert.equal(cleanLine("\t5 text Help: 1,128×46, ID: InputRecord, Value: \u200e1,128\u200e×46"), "\t5 text ID: InputRecord, Value: 1,128×46");
  assert.equal(cleanLine("9 button Delete, Help: Delete the last digit"), "9 button Delete, Help: Delete the last digit");
});

test("table rows and document content are never collapsed", () => {
  const rows = Array.from({ length: 20 }, (_, r) => `\t\t${r + 2} row\n\t\t\t${r + 100} cell Value: ${r}`).join("\n");
  const src = `0 window\n\t1 table\n${rows}`;
  assert.equal(compactState(src), src);
});

test("an unchanged state is not sent again; a changed one is sent compacted", () => {
  const t = new Thread();
  const seen = new Map();
  const call = (id) => ({ id, type: "function", function: { name: "observe", arguments: "{}" } });
  const state = calculator(30);
  record(t, "", [{ call: call("a"), app: "Calculator", text: "ok", state }], seen, "r");
  record(t, "", [{ call: call("b"), app: "Calculator", text: "ok", state }], seen, "r");
  record(t, "", [{ call: call("c"), app: "Calculator", text: "ok", state: state.replace("Equals", "Equals (pressed)") }], seen, "r");
  const tools = t.log.filter((m) => m.role === "tool");
  assert.match(tools[0].content, /more rows like these/);
  assert.match(tools[1].content, /App state unchanged/);
  assert.equal(tools[1].meta.kind, "result"); // the first full state stays this app's newest state
  assert.match(tools[2].content, /App state now:/);
  assert.equal(tools[2].meta.kind, "state");
});
