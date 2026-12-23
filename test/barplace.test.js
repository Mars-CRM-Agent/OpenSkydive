// place_bar: the deciders' way to lock, unlock, move and reset OpenSkydive's own command bar (openskydive://set).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PLACES, placeBar, placeChange, placeLink, placeNote } from "../src/agent/barplace.js";
import { toolsFor, toPlan } from "../src/agent/tools.js";
import { CHANNEL_TOOLS } from "../src/agent/channel.js";
import { ALLOWED } from "../src/channel/launch.js";
import { instructions } from "../src/channel/instructions.js";

const bar = (a) => ({ target: "command_bar", ...a });
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const names = (tools) => tools.map((t) => t.function.name);

test("the built-in planner always has place_bar: the model decides by meaning, no word list does", () => {
  for (const said of ["锁定当前位置", "别让它再跑了", "stop it from moving around", "compute 12 + 30", "把这个窗口居中"]) {
    assert.ok(names(toolsFor([{ role: "user", content: said }])).includes("place_bar"), said);
  }
});

test("place_bar needs no app and passes its arguments on", () => {
  assert.deepEqual(toPlan("place_bar", { lock: true }), { place: { lock: true } });
});

test("arguments become a place, a nudge, a lock or a clear refusal", () => {
  assert.deepEqual(placeChange({ target: "command_bar", lock: true }), { lock: true });
  assert.deepEqual(placeChange({ target: "command_bar", to: "top_left", lock: null }), { to: "top_left" });
  assert.deepEqual(placeChange({ target: "command_bar", nudge: "down" }), { nudge: "down", steps: 1 });
  assert.deepEqual(placeChange({ target: "command_bar", nudge: "left", steps: 3, lock: false }), { nudge: "left", steps: 3, lock: false });
  for (const [bad, why] of [[{}, /lock, to or nudge/], [{ lock: "yes" }, /true or false/], [{ to: "moon" }, /to must be/], [{ nudge: "in" }, /nudge must be/],
    [{ to: "top", nudge: "up" }, /not both/], [{ nudge: "up", steps: 0 }, /steps/], [{ nudge: "up", steps: 1.5 }, /steps/], [{ nudge: "up", steps: 11 }, /steps/]]) {
    assert.match(placeChange(bar(bad)).error, why, JSON.stringify(bad));
  }
});

test("a call about something else is refused: the model says what the user means", async () => {
  const opened = [];
  for (const target of ["app_window", "screen", "content"]) assert.match(await placeBar({ target, to: "middle" }, async (l) => opened.push(l)), /^error: nothing was moved/);
  assert.match(await placeBar({ lock: true }, async (l) => opened.push(l)), /^error: target must be/);
  assert.deepEqual(opened, []);
});

test("the link locks after a move and unlocks before it", () => {
  assert.equal(placeLink({ to: "top_left", lock: true }), "openskydive://set?barPlace=top_left&barLocked=true");
  assert.equal(placeLink({ to: "default", lock: false }), "openskydive://set?barLocked=false&barPlace=default");
  assert.equal(placeLink({ nudge: "down", steps: 2 }), "openskydive://set?barNudge=down%3A2");
});

test("placeBar opens the link once; bad arguments go back to the model without opening anything", async () => {
  const opened = [];
  const open = async (link) => { opened.push(link); };
  assert.match(await placeBar({ target: "command_bar", to: "default" }, open), /^ok: .*top centre.*stays locked.*language of the user/);
  assert.match(await placeBar({ target: "command_bar", to: "sideways" }, open), /^error: /);
  assert.deepEqual(opened, ["openskydive://set?barPlace=default"]);
  assert.match(placeNote({ lock: true }), /locked: dragging does not move it/);
});

test("every MCP decider is offered place_bar and told when to call it", () => {
  assert.ok(CHANNEL_TOOLS.find((x) => x.name === "place_bar")?.inputSchema.properties.lock);
  assert.ok(ALLOWED.includes("mcp__openskydive__place_bar"));
  for (const os of ["darwin", "win32"]) assert.match(instructions(os), /call place_bar/);
});

test("both apps know every place, the nudges and the lock of the link", () => {
  const list = PLACES.map((p) => `"${p}"`).join(", ");
  assert.ok(read("app/Sources/OpenSkydive/BarSpot.swift").includes(`[${list}]`));
  assert.ok(read("app-win/src/OpenSkydive.Win/CommandBar/BarSpot.cs").includes(`[${list}]`));
  for (const f of ["app/Sources/OpenSkydive/SettingsLink.swift", "app-win/src/OpenSkydive.Win/Shell/SettingsLink.cs"]) {
    for (const key of ["barPlace", "barNudge", "barLocked"]) assert.ok(read(f).includes(`"${key}"`), `${f} ${key}`);
  }
});
