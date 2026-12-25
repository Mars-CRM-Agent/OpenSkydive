// Asked for "your version", a live planner answered with its model's own name and number, and asked for OpenSkydive's
// version it could not say it (0.1.56): no planner was told which app and version it is, and the installed app shipped
// without the product docs. Every planner now gets the running version, and both packages carry docs/product.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeExecutor } from "./fake-llm.js";
import { RunManager } from "../src/agent/runs.js";
import { CloudFallback } from "../src/agent/fallback.js";
import { DoubaoBrain } from "../src/agent/doubao.js";
import { CLOUD_PROVIDER, LIVE_PROVIDER } from "../src/account/index.js";
import { Engine } from "../src/engine.js";
import { platform } from "../src/platform/index.js";
import { instructions } from "../src/channel/instructions.js";
import { searchProductDocs } from "../src/agent/product-docs.js";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const { version } = JSON.parse(read("package.json"));
const SYSTEM = { darwin: "macOS", win32: "Windows" }[platform.name];
const PLANNERS = [
  { name: "own", baseUrl: "http://127.0.0.1:9/v1", model: "some-chat-model" },
  { name: CLOUD_PROVIDER, baseUrl: "http://127.0.0.1:9/v1", model: "Mars-2.0 Flare" },
  { name: LIVE_PROVIDER, realtime: "mars-live", model: "Mars-Live 1.0", baseUrl: "ws://127.0.0.1:9" },
  { name: "gemini-live", realtime: "gemini-live", model: "gemini-3.1-flash-live-preview" },
  { name: "doubao-live", realtime: "doubao", model: "1.3.0.0" },
];
const SAID_AS = { "gemini-live": "Gemini Live", "doubao-live": "Doubao Seed-Realtime 1.0" };

// Runs one command-bar request on `p` and gives back the system prompt its planner got.
async function promptOf(p, { planner, fallback } = {}) {
  const seen = [];
  const answer = { async turn({ messages }) { seen.push(messages.find((m) => m.role === "system").content); return { text: "ok", calls: [] }; }, close() {} };
  const rt = { cfg: { provider: p, providers: PLANNERS, agent: { realtime: true }, logDir: mkdtempSync(join(tmpdir(), "osd-ver-")) }, run: (fn) => fn(), engine: new Engine(new FakeExecutor(), null, { pollMs: 20 }), log() {} };
  const runs = new RunManager(rt, { planner: () => planner ?? answer, ...(fallback && { fallback: (x) => new CloudFallback({ provider: x, providers: PLANNERS, build: () => answer }) }) });
  await runs.start("你现在版本号是多少？", { provider: p.name, thread: "new" }).closed;
  return seen[0];
}

for (const p of PLANNERS) {
  test(`${p.name}: the planner knows it is OpenSkydive, the running version, the system and which model it is`, async () => {
    const s = await promptOf(p);
    assert.ok(s.includes(`OpenSkydive ${version} on ${SYSTEM}`), "the running version is in the prompt");
    assert.match(s, /with no tool, and never open Settings or read the screen/);
    assert.match(s, /You cannot know whether a newer version is out, so never say that this is the latest one/);
    assert.ok(s.includes(`The model that works for you now is ${SAID_AS[p.name] ?? p.model}. It is not your name`));
  });
}

test("a run that moves to the hosted model names that model, not the one that failed", async () => {
  const failing = { async turn() { throw new Error("own: HTTP 500 upstream went away"); }, close() {} };
  const s = await promptOf(PLANNERS[0], { planner: failing, fallback: true });
  assert.ok(s.includes("The model that works for you now is Mars-2.0 Flare"));
  assert.ok(!s.includes("some-chat-model"));
});

test("Doubao's session instructions carry the identity", async () => {
  const system = await promptOf(PLANNERS[4]);
  const b = new DoubaoBrain({ name: "db", apiKey: "k" }, {});
  assert.ok(b.instructions([{ role: "system", content: system }, { role: "user", content: "hi" }]).includes(`OpenSkydive ${version} on ${SYSTEM}`));
});

test("the outside decider is told the version on both systems", () => {
  assert.ok(instructions("darwin").includes(`OpenSkydive ${version} on macOS`));
  assert.ok(instructions("win32").includes(`OpenSkydive ${version} on Windows`));
});

test("no version is written into the prompt's source", () => {
  for (const f of ["src/agent/identity.js", "src/version.js", "src/channel/instructions.js"]) {
    const code = read(f).split("\n").filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("/**")).join("\n");
    assert.doesNotMatch(code, /\b0\.1\.\d+/, f);
  }
});

test("both packages and the npm files list ship docs/product, which product_docs reads", () => {
  assert.match(read("app/build.sh"), /archive HEAD [^|]*docs\/product/);
  assert.match(read("app/build.sh"), /rsync [^\n]*docs\/product" "\$OUT\/Contents\/Resources\/service\/docs\/"/);
  assert.match(read("app-win/package.ps1"), /Copy-Item -Recurse \(Join-Path \$repo "docs\\product"\) \$docs/);
  assert.ok(JSON.parse(read("package.json")).files.includes("docs/product"));
});

test("the product docs answer a question about the version or updates", () => {
  for (const q of ["version", "版本号", "怎么检查更新", "check for updates"]) assert.equal(searchProductDocs(q)[0]?.heading, "Version and updates", q);
});
