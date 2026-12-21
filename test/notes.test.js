// Task-class notes (src/agent/notes.js) and press_key repeat (tools.js): a note is added only when the
// request's words fit its class, and a repeated key becomes one key step with its count.
import { test } from "node:test";
import assert from "node:assert/strict";
import { taskNotes, VIDEO_NOTE, COPY_NOTE, NEW_DOC_NOTE, AUTOMATION_NOTE } from "../src/agent/notes.js";
import * as notes from "../src/agent/notes.js";
import { toPlan, MAX_REPEAT } from "../src/agent/tools.js";

test("a request gets the notes of its classes only", () => {
  assert.equal(taskNotes("Turn on Dark Mode."), "");
  assert.equal(taskNotes("Rename the files in photos to trip-1 to trip-5."), "");
  assert.equal(taskNotes("Go to the frame where the title card appears."), VIDEO_NOTE);
  assert.equal(taskNotes("把视频停在第一个出现猫的画面"), VIDEO_NOTE);
  assert.equal(taskNotes("Copy the paragraph from notes.txt into the email."), COPY_NOTE);
  assert.equal(taskNotes("Put the list from report.pdf into a new spreadsheet."), NEW_DOC_NOTE);
  assert.equal(taskNotes("Copy the table from data.pdf into a new Numbers sheet."), COPY_NOTE + NEW_DOC_NOTE);
  assert.equal(taskNotes("Start a new blank presentation."), NEW_DOC_NOTE);
});

test("notes read the thread's earlier requests, and Windows gets ctrl+n", () => {
  assert.equal(taskNotes(["continue", "Scrub the video to the explosion."]), VIDEO_NOTE);
  assert.match(taskNotes("Create a new document.", { mod: "ctrl" }), /Press ctrl\+n for a new document/);
  assert.doesNotMatch(taskNotes("Create a new document.", { mod: "ctrl" }), /cmd\+n/);
});

test("the copy note reads the open window instead of guessing a path, and checks the table's arrangement", () => {
  assert.match(COPY_NOTE, /observe that app; open the file only when no window shows it, and never guess its path/);
  assert.match(COPY_NOTE, /every row sits in one row, in the source's column order/);
});

test("the video note keeps the movie paused and steps frames instead of playing", () => {
  assert.match(VIDEO_NOTE, /never play the video to look for the moment/);
  assert.match(VIDEO_NOTE, /press_key Right with repeat 30 \(one second; fewer only when the moment may be shorter\), then observe with screenshot/);
  assert.match(VIDEO_NOTE, /video paused/);
});

test("an automation request gets the automation note; a keyboard shortcut does not", () => {
  assert.equal(taskNotes("Create a shortcut named 'Greet' that shows the text Hi."), AUTOMATION_NOTE);
  assert.equal(taskNotes("建一个快捷指令，显示文字你好"), AUTOMATION_NOTE);
  assert.equal(taskNotes("Build a workflow that resizes images."), AUTOMATION_NOTE);
  assert.equal(taskNotes("Press the keyboard shortcut for Save."), "");
  assert.equal(taskNotes("Use the shortcut key cmd+s."), "");
  assert.match(taskNotes("Make a shortcut.", { mod: "ctrl" }), /press ctrl\+a, type the name/);
  assert.match(AUTOMATION_NOTE, /never add it in place of the action asked for/);
  assert.match(AUTOMATION_NOTE, /click double true/);
  assert.match(AUTOMATION_NOTE, /Name it first: click its name field, press cmd\+a/);
  assert.match(AUTOMATION_NOTE, /click its search field first/);
  assert.match(AUTOMATION_NOTE, /click the token, observe, then type_text/);
});

test("press_key repeat becomes one key step that carries the count", () => {
  assert.deepEqual(toPlan("press_key", { app: "Player", key: "Right" }).plan.steps, [{ key: "Right" }]);
  assert.deepEqual(toPlan("press_key", { app: "Player", key: "Right", repeat: 1 }).plan.steps, [{ key: "Right" }]);
  assert.deepEqual(toPlan("press_key", { app: "Player", key: "Left", repeat: 3 }).plan.steps, [{ key: "Left", repeat: 3 }]);
  assert.deepEqual(toPlan("press_key", { app: "Player", key: "Right", repeat: MAX_REPEAT }).plan.steps, [{ key: "Right", repeat: MAX_REPEAT }]);
  for (const repeat of [0, -1, 1.5, MAX_REPEAT + 1, "3"]) assert.match(toPlan("press_key", { app: "Player", key: "Right", repeat }).error, /repeat must be a whole number/);
});

test("a request about look-alike pictures gets the look-alike note, with Windows' Delete key", () => {
  const { LOOKALIKE_NOTE } = notes;
  assert.equal(taskNotes("打开相册，删除重复的照片"), LOOKALIKE_NOTE);
  assert.equal(taskNotes("Remove the duplicate photos from my library."), LOOKALIKE_NOTE);
  assert.equal(taskNotes("Delete the blurry pictures."), LOOKALIKE_NOTE);
  assert.equal(taskNotes("Do the same as yesterday."), "");
  assert.match(LOOKALIKE_NOTE, /judge only from screenshots/);
  assert.match(taskNotes("删除重复的照片", { mod: "ctrl" }), /press_key Delete/);
  assert.doesNotMatch(taskNotes("删除重复的照片", { mod: "ctrl" }), /cmd\+BackSpace/);
});
