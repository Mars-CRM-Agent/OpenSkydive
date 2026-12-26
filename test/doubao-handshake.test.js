// Issue #196: a refused Doubao handshake (401 key not accepted, 403 model not activated or no quota) shows a
// localized sentence in the command bar on both apps, never the raw WebSocket error.
// The string checks always run. The macOS check compiles DoubaoASR.swift against a fake server on 127.0.0.1
// and runs with OPENSKYDIVE_SWIFT_TESTS=1 on a Mac (build through cpu-build-gate). Windows runs the same
// fake-server check in app-win/tests/DoubaoHandshakeTests (dotnet run on Windows).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadTable } from "../app/l10n.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(join(root, p), "utf8");
const swift = read("app/Sources/OpenSkydive/DoubaoASR.swift");
const literals = [...swift.matchAll(/case 40[13]: return String\(ui: "([^"]+)"\)/g)].map((m) => m[1]);

test("macOS: 401 and 403 have their own sentence, translated in both Chinese tables", () => {
  assert.equal(literals.length, 2);
  for (const lang of ["zh-Hans", "zh-Hant"]) {
    const table = loadTable(lang, "Localizable");
    for (const key of literals) assert.ok(table.get(key), `${lang} lacks "${key.slice(0, 30)}…"`);
  }
});

test("Windows: both keys exist in en-US, zh-Hans and zh-Hant and match the macOS wording", () => {
  const cs = read("app-win/src/OpenSkydive.Win/CommandBar/DoubaoAsr.cs");
  assert.match(cs, /401 => "Voice_DoubaoKeyRejected"/);
  assert.match(cs, /403 => "Voice_DoubaoNotActivated"/);
  const value = (lang, key) => read(`app-win/src/OpenSkydive.Win/Strings/${lang}/Resources.resw`)
    .match(new RegExp(`name="${key}"[^>]*><value>([^<]+)</value>`))?.[1]?.replace(/&amp;/g, "&");
  assert.equal(value("en-US", "Voice_DoubaoKeyRejected"), literals[0]);
  assert.equal(value("en-US", "Voice_DoubaoNotActivated"), literals[1]);
  for (const lang of ["zh-Hans", "zh-Hant"]) {
    const table = loadTable(lang, "Localizable");
    assert.equal(value(lang, "Voice_DoubaoKeyRejected"), table.get(literals[0]), `${lang} 401 differs from macOS`);
    assert.equal(value(lang, "Voice_DoubaoNotActivated"), table.get(literals[1]), `${lang} 403 differs from macOS`);
  }
});

// Answers each WebSocket upgrade with `status`; remembers whether the request carried an API key header.
async function fakeServer(status) {
  const seen = { key: false };
  const server = createServer((sock) => {
    let head = "";
    sock.on("data", (d) => {
      head += d.toString("latin1");
      if (!head.includes("\r\n\r\n")) return;
      seen.key = /\r\nx-api-key:/i.test(head);
      sock.end(`HTTP/1.1 ${status} Refused\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { url: `ws://127.0.0.1:${server.address().port}/api/v3/sauc/bigmodel_async`, seen, close: () => server.close() };
}

const runSwift = process.platform === "darwin" && process.env.OPENSKYDIVE_SWIFT_TESTS === "1";
test("macOS: a fake server's 401 and 403 read as the localized sentences", { skip: !runSwift && "set OPENSKYDIVE_SWIFT_TESTS=1 on a Mac" }, async () => {
  const bin = join(mkdtempSync(join(tmpdir(), "doubao-handshake-")), "doubao-handshake");
  execFileSync("swiftc", ["-parse-as-library", "-o", bin, join(root, "app/Sources/OpenSkydive/DoubaoASR.swift"),
    join(root, "test/swift/doubao-handshake/shim.swift"), join(root, "test/swift/doubao-handshake/run.swift")], { stdio: "inherit" });
  const want = { en: ["Doubao didn't accept the key", "Doubao accepted the key"], "zh-Hans": ["豆包没有接受密钥", "豆包密钥有效"], "zh-Hant": ["豆包未接受金鑰", "豆包金鑰有效"] };
  const run = async (status, lang) => {
    const srv = await fakeServer(status);
    try {
      const out = await new Promise((resolve, reject) => {
        import("node:child_process").then(({ execFile }) => execFile(bin, [srv.url], {
          env: { ...process.env, TEST_LANG: lang, TEST_RESOURCES: join(root, "app/Resources") }, timeout: 20000,
        }, (err, stdout) => (err ? reject(err) : resolve(stdout))));
      });
      assert.ok(srv.seen.key, `${status}: the handshake sent X-Api-Key`);
      return JSON.parse(out.trim()).error;
    } finally { srv.close(); }
  };
  for (const [lang, [rejected, inactive]] of Object.entries(want)) {
    const e401 = await run(401, lang), e403 = await run(403, lang);
    assert.ok(e401.startsWith(rejected), `${lang} 401: ${e401}`);
    assert.ok(e403.startsWith(inactive), `${lang} 403: ${e403}`);
    for (const e of [e401, e403]) {
      assert.ok(e.includes("Mars"), `${lang}: offers Mars Voice`);
      assert.ok(!e.includes("fake-not-a-key"), `${lang}: the key never shows`);
    }
  }
  const e500 = await run(500, "en");
  assert.ok(e500.startsWith("Doubao: "), `500 keeps the system's words: ${e500}`);
});
