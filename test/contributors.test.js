// Keeps the README contributors wall, its avatars and docs/contributors/contributors.json in step.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AVATARS, DATA, PER_ROW, READMES, avatarSvg, check, loadData, renderWall, replaceWall, root, validate } from "../scripts/contributors.js";

describe("contributors wall", () => {
  it("matches the data file in all three READMEs and has one avatar per entry", () => {
    assert.deepEqual(check(), []);
  });

  it("accepts a Windows checkout whose READMEs have CRLF line endings", () => {
    const dir = mkdtempSync(join(tmpdir(), "osd-contrib-"));
    try {
      cpSync(join(root, "docs/contributors"), join(dir, "docs/contributors"), { recursive: true });
      for (const f of READMES) writeFileSync(join(dir, f), readFileSync(join(root, f), "utf8").replace(/\n/g, "\r\n"));
      assert.deepEqual(check(dir), []);
      assert.ok(readFileSync(join(dir, DATA), "utf8").length > 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps every avatar self-contained, so GitHub shows it inside an <img>", () => {
    for (const { login } of loadData().contributors) {
      const svg = readFileSync(join(root, AVATARS, `${login}.svg`), "utf8");
      assert.match(svg, /href="data:image\/(png|jpeg|gif|webp);base64,/, login);
      assert.doesNotMatch(svg, /href="https?:/, `${login} links an external image`);
      assert.match(svg, /<clipPath id="c"><circle /, login);
    }
  });

  it("breaks the wall into rows of at most twelve", () => {
    const data = { contributors: Array.from({ length: 25 }, (_, i) => ({ login: `user${i}` })) };
    const rows = renderWall(data).split("\n<br>\n");
    assert.equal(rows.length, 3);
    assert.ok(rows.every((r) => (r.match(/<a /g) ?? []).length <= PER_ROW));
  });

  it("rejects bots, duplicates, unknown types and evidence outside this repository", () => {
    const ok = { types: ["code"], evidence: ["https://github.com/Mars-CRM-Agent/OpenSkydive/pull/1"] };
    assert.deepEqual(validate({ contributors: [{ login: "someone", ...ok }] }), []);
    assert.equal(validate({ contributors: [{ login: "dependabot[bot]", ...ok }] }).length, 2);
    assert.equal(validate({ contributors: [{ login: "a", ...ok }, { login: "A", ...ok }] }).length, 1);
    assert.equal(validate({ contributors: [{ login: "a", ...ok, types: ["fame"] }] }).length, 1);
    assert.equal(validate({ contributors: [{ login: "a", ...ok, evidence: ["https://example.com/x"] }] }).length, 1);
  });

  it("replaces only the text between the markers", () => {
    const md = "a\n<!-- contributors:start -->\nold\n<!-- contributors:end -->\nb";
    assert.equal(replaceWall(md, "NEW"), "a\nNEW\nb");
    assert.throws(() => replaceWall("no markers", "x"));
    assert.match(avatarSvg("x", "image/png", new Uint8Array([1])), /data:image\/png;base64,AQ==/);
  });
});
