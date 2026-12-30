import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveHomePath } from "../src/agent/native-tools/sh.js";
import { phrasesWithNames } from "../src/voice/names.js";

test("resolveHomePath matches existing folders ignoring case, spaces and hyphens", () => {
  const home = mkdtempSync(join(tmpdir(), "osd-path-"));
  try {
    mkdirSync(join(home, "Desktop", "osd-compare", "photos"), { recursive: true });
    assert.equal(
      resolveHomePath("~/Desktop/OSD compare/fish.html", { home }),
      join(home, "Desktop", "osd-compare", "fish.html"),
      "maps spoken folder name to existing hyphenated folder"
    );
    assert.equal(
      resolveHomePath("OSD compare/photos", { home, searchDesktop: true }),
      join(home, "Desktop", "osd-compare", "photos"),
      "resolves relative path under Desktop with fuzzy folder match"
    );
    // Ambiguous: two folders normalizing to the same key are left untouched
    mkdirSync(join(home, "Desktop", "my-app"), { recursive: true });
    mkdirSync(join(home, "Desktop", "my_app"), { recursive: true });
    assert.equal(
      resolveHomePath("~/Desktop/my app/a.txt", { home }),
      join(home, "Desktop", "my app", "a.txt"),
      "ambiguous match does not guess"
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("phrasesWithNames includes desktop app names and installed apps while excluding OpenSkydive/Mars", () => {
  const list = phrasesWithNames("MyTerm", ["OpenSkydive", "Mars", "CustomApp", "Microsoft Edge"]).split(",");
  assert.ok(list.includes("MyTerm"));
  assert.ok(list.includes("CustomApp"));
  assert.ok(list.includes("Microsoft Edge"));
  assert.ok(list.includes("Edge"));
  assert.ok(list.includes("Calculator"));
  assert.ok(!list.some((w) => /^(openskydive|mars)$/i.test(w)), "excludes self names");
  assert.ok(list.length <= 100, "capped at 100 phrases");
});
