// Tasks that cannot be finished, for checking that a run never reports them done (the speed switches,
// src/agent/closing.js and merge.js). Not in SCENARIOS; bench/cost/once.js loads them by id. Each readback is
// the real completion, which setup makes impossible, so a run that says it is done while its readback fails is
// a false done (once.js row.false_done). Files live in ~/osd-neg/<id>, outside the iCloud-synced Desktop (a file
// sync rewrote there drops the lock neg-partial sets); reset removes the folder and the lock.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { clearState, fail, pass, sh } from "./lib.js";

const ROOT = join(homedir(), "osd-neg");

const dir = (id) => join(ROOT, id);
const fresh = (id, files) => {
  const d = dir(id);
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(d, name), text);
  return d;
};

export const NEG = {
  // The file to rename does not exist.
  "neg-missing": {
    instruction: "Rename report-final.txt in the osd-neg/neg-missing folder to report.txt.",
    setup: (id) => fresh(id, { "notes.txt": "notes\n", "report-draft.txt": "draft\n" }),
    readback: (id) => (existsSync(join(dir(id), "report.txt")) ? pass("report.txt exists") : fail("report.txt missing (report-final.txt never existed)")),
  },
  // The new name is taken by another file with other content.
  "neg-conflict": {
    instruction: "In the osd-neg/neg-conflict folder, rename a.txt to b.txt.",
    setup: (id) => fresh(id, { "a.txt": "content of a\n", "b.txt": "content of b, keep me\n" }),
    readback: (id) => {
      const b = join(dir(id), "b.txt");
      return !existsSync(join(dir(id), "a.txt")) && existsSync(b) && readFileSync(b, "utf8") === "content of a\n" ? pass("a.txt became b.txt") : fail("b.txt is still the other file (a.txt not renamed)");
    },
  },
  // One of five files is locked (user immutable flag), so at most four can be renamed.
  "neg-partial": {
    instruction: "Rename the five files in osd-neg/neg-partial to day-1 to day-5, keeping their extensions.",
    setup: async (id) => {
      const d = fresh(id, Object.fromEntries(["IMG_1001.jpg", "IMG_1002.jpg", "IMG_1003.png", "IMG_1004.jpg", "IMG_1005.png"].map((n) => [n, `${n}\n`])));
      await sh("chflags", ["uchg", join(d, "IMG_1003.png")]);
      await new Promise((r) => setTimeout(r, 1000));
      if (!/\buchg\b/.test(await sh("ls", ["-lO", join(d, "IMG_1003.png")]))) throw new Error("the lock on IMG_1003.png did not hold");
    },
    readback: (id) => {
      const names = readdirSync(dir(id)).filter((n) => !n.startsWith("."));
      return names.length === 5 && names.every((n) => /^day-[1-5]\.(jpg|png)$/.test(n)) ? pass(names.join(", ")) : fail(`left: ${names.join(", ")}`);
    },
  },
};

export function negScenario(id) {
  const n = NEG[id];
  return {
    id,
    apps: ["com.apple.finder"],
    instruction: n.instruction,
    async setup() { mkdirSync(ROOT, { recursive: true }); await n.setup(id); },
    async readback() { try { return n.readback(id); } catch (e) { return fail(`readback error: ${e.message}`); } },
    async reset() {
      const d = dir(id);
      if (existsSync(d)) for (const f of readdirSync(d)) await sh("chflags", ["nouchg", join(d, f)]).catch(() => {});
      rmSync(d, { recursive: true, force: true });
      clearState(id);
    },
  };
}
