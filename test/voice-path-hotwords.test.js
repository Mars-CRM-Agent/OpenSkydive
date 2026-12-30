import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveHomePath } from "../src/agent/native-tools/sh.js";

test("resolveHomePath fuzzy-matches intermediate existing directories only, never the final segment", () => {
  const home = mkdtempSync(join(tmpdir(), "osd-path-"));
  try {
    mkdirSync(join(home, "Desktop", "osd-compare", "photos"), { recursive: true });
    // Positive: intermediate directory "OSD compare" maps to existing directory "osd-compare"
    assert.equal(
      resolveHomePath("~/Desktop/OSD compare/fish.html", { home }),
      join(home, "Desktop", "osd-compare", "fish.html"),
      "maps spoken intermediate folder name to existing hyphenated folder"
    );
    assert.equal(
      resolveHomePath("OSD compare/photos", { home, searchDesktop: true }),
      join(home, "Desktop", "osd-compare", "photos"),
      "resolves relative path under Desktop with fuzzy intermediate directory"
    );

    // Negative 1: existing file mypage.html must NOT be overwritten when asking for my-page.html
    writeFileSync(join(home, "Desktop", "mypage.html"), "original");
    assert.equal(
      resolveHomePath("~/Desktop/my-page.html", { home }),
      join(home, "Desktop", "my-page.html"),
      "final segment is never fuzzy-matched against an existing file"
    );

    // Negative 2: final segment matching an existing directory name is also not fuzzy-matched
    assert.equal(
      resolveHomePath("~/Desktop/OSD compare", { home }),
      join(home, "Desktop", "OSD compare"),
      "final segment is kept verbatim even when a similar directory exists"
    );

    // Negative 3: intermediate match must be a directory, never a regular file
    writeFileSync(join(home, "Desktop", "plain-file"), "not a dir");
    assert.equal(
      resolveHomePath("~/Desktop/plain file/child.txt", { home }),
      join(home, "Desktop", "plain file", "child.txt"),
      "intermediate segment does not match a regular file"
    );

    // Negative 4: ambiguous directories are left untouched
    mkdirSync(join(home, "Desktop", "my-app"), { recursive: true });
    mkdirSync(join(home, "Desktop", "my_app"), { recursive: true });
    assert.equal(
      resolveHomePath("~/Desktop/my app/a.txt", { home }),
      join(home, "Desktop", "my app", "a.txt"),
      "ambiguous intermediate directory match does not guess"
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
