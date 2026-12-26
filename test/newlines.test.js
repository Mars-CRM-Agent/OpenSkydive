// An escaped newline before wide text is a line break; any other stays as written (src/agent/newlines.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { wideNewlines } from "../src/agent/newlines.js";
import { toPlan, unescapeNewlines } from "../src/agent/tools.js";
import { runTextEdit } from "../src/agent/native-tools/iwork.js";

test("wideNewlines: an escaped newline before Chinese text becomes a line break", () => {
  assert.equal(wideNewlines("一二三\\n四五六"), "一二三\n四五六");
  assert.equal(wideNewlines("\\n四五六"), "\n四五六");
  assert.equal(wideNewlines("Café\\nété"), "Café\nété");
});

test("wideNewlines: paths, code, English and mixed text stay as written", () => {
  for (const t of ["C:\\temp\\new", "a\\nb", "printf(\"\\n\")", "第一行\\nSecond", "已有\n换行\\n四", "转义\\\\n四", "no escape"]) assert.equal(wideNewlines(t), t);
});

test("type_text and the TextEdit tool write the line break, not the two characters", async () => {
  assert.equal(unescapeNewlines("\\n四五六"), "\n四五六");
  assert.deepEqual(toPlan("type_text", { app: "TextEdit", text: "\\n四五六" }).plan.steps, [{ type: "\n四五六" }]);
  const dir = mkdtempSync(join(tmpdir(), "nl-")), calls = [];
  const r = await runTextEdit({ action: "write_document", text: "一二三\\n四五六", save_path: "~/steer-add.txt" }, { run: async (...a) => calls.push(a), home: dir });
  assert.match(r.text, /^ok: saved/);
  assert.equal(readFileSync(join(dir, "steer-add.txt"), "utf8"), "一二三\n四五六");
});
