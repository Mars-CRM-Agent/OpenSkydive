import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveHomePath } from "../src/agent/native-tools/sh.js";
import { runAppearance } from "../src/agent/native-tools/appearance.js";
import { parseDueDateTime, runReminders } from "../src/agent/native-tools/reminders.js";
import { buildShortcutPlist } from "../src/agent/native-tools/shortcuts.js";
import { runFiles } from "../src/agent/native-tools/files.js";
import { runNumbers, runPages, runTextEdit } from "../src/agent/native-tools/iwork.js";
import { runQuickTime } from "../src/agent/native-tools/quicktime.js";
import { runKeynote } from "../src/agent/native-tools/keynote.js";
import { toPlan, toolsFor } from "../src/agent/tools.js";
import { Verifier } from "../src/agent/verify.js";

test("resolveHomePath: expands ~, checks Desktop fallback, blocks outside home and sensitive dirs", () => {
  const home = mkdtempSync(join(tmpdir(), "osd-home-"));
  try {
    mkdirSync(join(home, "Desktop", "osd-compare", "photos"), { recursive: true });
    assert.equal(resolveHomePath("~/Desktop", { home }), join(home, "Desktop"));
    assert.equal(resolveHomePath("osd-compare/photos", { home, searchDesktop: true }), join(home, "Desktop", "osd-compare", "photos"));
    assert.throws(() => resolveHomePath("/etc/passwd", { home }), /inside the home folder/);
    assert.throws(() => resolveHomePath("~/.ssh/id_rsa", { home }), /sensitive path/);
    assert.throws(() => resolveHomePath("~/.config/openskydive/config.json", { home }), /sensitive path/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("system_appearance: works on macOS and Windows via injected runner", async () => {
  const calls = [];
  const run = async (cmd, args) => { calls.push([cmd, args]); return cmd === "powershell.exe" ? "dark" : "true"; };
  const mac = await runAppearance({ mode: "dark" }, { os: "darwin", run });
  assert.match(mac.text, /^ok: macOS appearance is now Dark Mode/);
  const win = await runAppearance({ mode: "dark" }, { os: "win32", run });
  assert.match(win.text, /^ok: Windows appearance is now Dark Mode/);
  const bad = await runAppearance({ mode: "sepia" }, { os: "darwin", run });
  assert.match(bad.text, /^error:/);
});

test("reminders: parseDueDateTime and add action", async () => {
  const base = new Date(2026, 11, 22, 10, 0, 0);
  assert.deepEqual(parseDueDateTime("tomorrow", "9 AM", base), { year: 2026, month: 12, day: 23, hours: 9, minutes: 0 });
  assert.deepEqual(parseDueDateTime("2026-12-25", "14:30", base), { year: 2026, month: 12, day: 25, hours: 14, minutes: 30 });
  assert.throws(() => parseDueDateTime("next-week", "9 AM", base), /invalid due_date/);
  let script = "";
  const r = await runReminders({ action: "add", title: "Call the dentist", due_date: "tomorrow", due_time: "9 AM" }, {
    now: () => base,
    run: async (_cmd, args) => { if (args[0] === "-l") return "OSD Compare"; script = args[1]; return "shown\nOSD Compare"; },
  });
  assert.match(r.text, /^ok: added reminder "Call the dentist" due 2026-12-23 09:00 in list "OSD Compare"/);
  assert.match(script, /set year of d to 2026/);
  assert.match(script, /set time of d to 32400/);
});

test("shortcuts: buildShortcutPlist builds valid workflow actions", () => {
  const plist = buildShortcutPlist([{ type: "show_result", text: "Hello" }]);
  assert.equal(plist.WFWorkflowActions.length, 1);
  assert.equal(plist.WFWorkflowActions[0].WFWorkflowActionIdentifier, "is.workflow.actions.showresult");
  assert.equal(plist.WFWorkflowActions[0].WFWorkflowActionParameters.Text, "Hello");
  assert.throws(() => buildShortcutPlist([]), /non-empty array/);
});

test("files: list and batch rename with swap safety and overwrite refusal", async () => {
  const home = mkdtempSync(join(tmpdir(), "osd-files-"));
  try {
    const dir = join(home, "Desktop", "photos");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "a.jpg"), "one");
    writeFileSync(join(dir, "b.png"), "two");
    const listed = await runFiles({ action: "list", path: "photos" }, { home });
    assert.match(listed.text, /a\.jpg\nb\.png/);
    // Swap names safely via two-phase temp rename
    const swapped = await runFiles({ action: "rename", path: "photos", renames: [{ from: "a.jpg", to: "b.png" }, { from: "b.png", to: "a.jpg" }] }, { home });
    assert.match(swapped.text, /^ok: renamed 2 file/);
    assert.equal(readFileSync(join(dir, "a.jpg"), "utf8"), "two");
    assert.equal(readFileSync(join(dir, "b.png"), "utf8"), "one");
    // Refuse overwrite of an untouched existing file
    const refused = await runFiles({ action: "rename", path: "photos", renames: [{ from: "a.jpg", to: "b.png" }] }, { home });
    assert.match(refused.text, /^error: target file already exists/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("iwork: numbers create_table, pages write_document, textedit write_document", async () => {
  let numScript = "";
  const nr = await runNumbers({ action: "create_table", rows: [["Region", "Q1"], ["North", "120"]] }, {
    run: async (_c, a) => { numScript = a[1]; return "Untitled"; },
  });
  assert.match(nr.text, /^ok: created Numbers document "Untitled" with 2x2 table/);
  assert.match(numScript, /set value of cell 2 of row 2 of t to "120"/);

  let pagesScript = "";
  const pr = await runPages({ action: "write_document", text: "Dear Alex,\nSee you Friday at 3 PM." }, {
    run: async (_c, a) => { pagesScript = a[1]; return "Untitled"; },
  });
  assert.match(pr.text, /^ok: wrote text into Pages document/);
  assert.match(pagesScript, /"Dear Alex," & return & "See you Friday at 3 PM\."/);

  const home = mkdtempSync(join(tmpdir(), "osd-te-"));
  try {
    const tr = await runTextEdit({ action: "write_document", text: "<h1>Fish facts</h1>", save_path: "~/Desktop/fish.html" }, {
      home,
      run: async () => "",
    });
    assert.match(tr.text, /^ok: saved plain text/);
    assert.equal(existsSync(join(home, "Desktop", "fish.html")), true);
    assert.equal(readFileSync(join(home, "Desktop", "fish.html"), "utf8"), "<h1>Fish facts</h1>");
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("quicktime: info and seek", async () => {
  const info = await runQuickTime({ action: "info" }, { run: async () => "red-frame.mp4\t/tmp/red-frame.mp4\t16.0\t0.0\tfalse" });
  assert.match(info.text, /duration=16\.000s/);
  const seek = await runQuickTime({ action: "seek", seconds: 12.0 }, { run: async () => "12.0\tfalse" });
  assert.match(seek.text, /^ok: QuickTime seeked to 12\.000s \(playing=false\)/);
});

test("keynote: update_chart selects chart via Tab, switches type and hides legend", async () => {
  let stage = 0;
  const actions = [];
  const x = {
    ax: async () => stage === 0
      ? "1 button Format"
      : "1 radio button Chart\n2 pop up button Value: 2D Pie\n3 check box Title: Legend Value: 1",
    key: async (_app, k) => { actions.push(`key:${k}`); stage = 1; },
    click: async (_app, idx, opts) => { actions.push(`click:${idx}${opts ? ":" + JSON.stringify(opts) : ""}`); },
  };
  const res = await runKeynote({ action: "update_chart", chart_type: "bar", legend: false }, { rt: { engine: { x } } });
  assert.match(res.text, /^ok: updated Keynote chart \(chart type -> 2D Bar, legend -> hidden\)/);
  assert.deepEqual(actions, ["key:Tab", 'click:2:{"option":"2D Bar"}', "click:3"]);
});

test("press_key: keys sequence expands with repeat and respects MAX_REPEAT", () => {
  const p = toPlan("press_key", { app: "Google Chrome", keys: ["Up", "Left", "Down", "Right"], repeat: 5 });
  assert.equal(p.plan.steps.length, 20);
  assert.deepEqual(p.plan.steps.slice(0, 4), [{ key: "Up" }, { key: "Left" }, { key: "Down" }, { key: "Right" }]);
  const bad = toPlan("press_key", { app: "Google Chrome", keys: ["Up", "Down"], repeat: 60 });
  assert.match(bad.error, /at most 100/);
});

test("toolsFor: intent-gates native tools and Verifier trusts direct native tool completion", async () => {
  const unrelated = toolsFor([{ role: "user", content: "Open Calculator and compute 2+2" }]).map((t) => t.function.name);
  assert.equal(unrelated.includes("reminders"), false);
  assert.equal(unrelated.includes("shortcuts"), false);
  assert.equal(unrelated.includes("system_appearance"), false);

  const darkTools = toolsFor([{ role: "user", content: "Turn on Dark Mode." }]).map((t) => t.function.name);
  assert.equal(darkTools.includes("system_appearance"), true);

  const v = new Verifier({ enabled: true });
  v.note([{ call: { function: { name: "system_appearance", arguments: '{"mode":"dark"}' } }, text: "ok: macOS appearance is now Dark Mode" }]);
  assert.equal(v.acted, true);
  assert.equal(v.looked, true);
  assert.equal(v.unchecked.size, 0);
  assert.equal(await v.review([], null, "Dark Mode is now on."), null);
});
