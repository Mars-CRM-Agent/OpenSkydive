// The prefetch lab (fixtures/prefetch-lab.html): three Safari tasks a planner finishes only by looking
// at screenshots, for the frame-prefetch A/B (src/agent/prefetch.js). Not in SCENARIOS; bench/cost/once.js
// loads pf-late, pf-scroll and pf-popup by id. Each setup opens the page in a new Safari window with a
// fresh seed (so no code is remembered between takes); the readback is the tab title the page sets
// ("Prefetch lab · <task> · ok"). Safari, not Chrome: on the test Macs the browser gateway's Chrome copy
// holds Chrome's default profile, so a scripted Google Chrome.app hands off to it and exits. The page is served
// from 127.0.0.1 by the bench process itself (Safari does not load file:// pages from ~/Desktop); the server
// lives from setup to reset, which bench/cost/once.js runs in one process.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { FIXTURES, applescript, asq, clearState, fail, loadState, pass, saveState, sh, until } from "./lib.js";

const SAFARI = "application \"Safari\"";
const URL_PART = "/prefetch-lab.html";
let server = null;

// The fixture on 127.0.0.1 (a free port), until reset.
function serve() {
  const page = readFileSync(join(FIXTURES, "prefetch-lab.html"));
  return new Promise((ok, fail) => {
    server = createServer((req, res) => { res.setHeader("content-type", "text/html; charset=utf-8"); res.end(page); });
    server.once("error", fail).listen(0, "127.0.0.1", () => ok(server.address().port));
  });
}

const titles = () => applescript(`tell ${SAFARI}
  set out to {}
  repeat with w in windows
    repeat with t in tabs of w
      set u to (URL of t as text)
      if u contains ${asq(URL_PART)} or (name of t as text) contains "Prefetch lab" then set end of out to (name of t as text)
    end repeat
  end repeat
  set AppleScript's text item delimiters to linefeed
  return out as text
end tell`, 5000).then((s) => s.split("\n").filter(Boolean));

async function closeLab() {
  await applescript(`tell ${SAFARI}
    repeat with w in (every window)
      repeat with t in (reverse of (tabs of w as list))
        set u to (URL of t as text)
        if u contains ${asq(URL_PART)} or (name of t as text) contains "Prefetch lab" then close t
      end repeat
    end repeat
  end tell`).catch(() => {});
}

// The page's code for a seed (the same formula as the fixture), for the reference solution.
export const labCode = (seed) => String(1000 + Math.floor((((seed * 9301 + 49297) % 233280) / 233280) * 9000));

export function labScenario(task, instruction) {
  const id = `pf-${task}`;
  return {
    id,
    apps: ["com.apple.Safari"],
    instruction,
    async setup() {
      await closeLab();
      const port = await serve();
      const seed = 1 + Math.floor(Math.random() * 100000);
      await sh("open", ["-g", "-a", "Safari"]);
      await applescript(`tell ${SAFARI} to make new document with properties {URL:${asq(`http://127.0.0.1:${port}${URL_PART}?seed=${seed}#${task}`)}}`);
      if (!(await until(async () => (await titles()).some((t) => t.includes("ready")), 10000, 300))) throw new Error("Safari did not show the prefetch lab");
      saveState(id, { seed });
    },
    async readback() {
      let list;
      try { list = await titles(); } catch (e) { return fail(`Safari not readable: ${e.message}`); }
      const t = list.find((x) => x.includes(`· ${task} ·`));
      if (!t) return fail("prefetch lab not open in Safari");
      return t.endsWith("· ok") ? pass(t) : fail(t);
    },
    async reset() {
      await closeLab();
      server?.close(); server = null;
      clearState(id);
    },
    seedOf: () => loadState(id)?.seed ?? null,
  };
}
