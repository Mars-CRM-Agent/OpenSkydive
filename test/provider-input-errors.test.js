// A refused relay save carries a code the apps word in their language (issue #442): the service sends one for every
// input check, and macOS (RelayInputError.swift, Localizable.strings) and Windows (RelayParts.cs, Resources.resw)
// word every code in English, Simplified and Traditional Chinese.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { providerOp } from "../src/provider-ops.js";
import { loadTable } from "../app/l10n.js";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const CODES = [...read("src/providers.js").matchAll(/refuse\("([a-z_]+)"/g)].map((m) => m[1]);

async function withConfig(fn) {
  const dir = mkdtempSync(join(tmpdir(), "osd-input-errors-"));
  const file = join(dir, "config.json");
  writeFileSync(file, JSON.stringify({ providers: [{ name: "my-relay", baseUrl: "http://127.0.0.1:9/v1", model: "m" }], provider: "my-relay" }));
  const prev = process.env.OPENSKYDIVE_KEYS_FILE;
  process.env.OPENSKYDIVE_KEYS_FILE = join(dir, "keys.json");
  try { await fn({ cfg: { file, providers: [] } }); } finally {
    if (prev === undefined) delete process.env.OPENSKYDIVE_KEYS_FILE; else process.env.OPENSKYDIVE_KEYS_FILE = prev;
    rmSync(dir, { recursive: true, force: true });
  }
}

test("providers.set returns a code and its values next to the English error", async () => {
  await withConfig(async (rt) => {
    const set = (input) => providerOp(rt, "set", { base_url: "http://127.0.0.1:9/v1", model: "m", format: "openai", test: false, ...input });
    const cases = [
      [{ name: "中转 站" }, "name_invalid", {}],
      [{ name: "openskydive-cloud" }, "name_reserved", { name: "openskydive-cloud" }],
      [{ name: "my_relay" }, "name_too_close", { name: "my_relay", other: "my-relay" }],
      [{ name: "b", fallbacks: ["b"] }, "fallback_self", {}],
      [{ name: "b", fallbacks: ["nope"] }, "fallback_unknown", { name: "nope" }],
      [{ name: "b", base_url: "relay.example.com" }, "base_url_invalid", {}],
      [{ name: "b", base_url: "ftp://relay.example.com" }, "base_url_scheme", {}],
      [{ name: "b", base_url: "" }, "needs_url_model", {}],
    ];
    for (const [input, code, params] of cases) {
      const r = await set(input);
      assert.equal(r.ok, false, code);
      assert.equal(r.code, code);
      assert.deepEqual(r.params, params, code);
      assert.match(r.error, /\w/, "the English message stays for agents");
    }
  });
});

test("an error that is not a refused input carries no code", async () => {
  await withConfig(async (rt) => {
    const r = await providerOp(rt, "use", { name: "nope" });
    assert.equal(r.ok, false);
    assert.equal(r.code, undefined);
  });
});

test("macOS and Windows word every input code in every interface language", () => {
  assert.ok(CODES.length >= 9, `found ${CODES}`);
  const swift = read("app/Sources/OpenSkydive/RelayInputError.swift");
  const cs = read("app-win/src/OpenSkydive.Win/Settings/RelayParts.cs");
  const keys = [...swift.matchAll(/String\(ui: "((?:[^"\\]|\\.)*)"\)/g)].map((m) => m[1].replace(/\\\([^)]*\)/g, "%@"));
  assert.equal(keys.length, CODES.length);
  for (const lang of ["zh-Hans", "zh-Hant"]) {
    const table = loadTable(lang, "Localizable");
    for (const k of keys) assert.ok(table.has(k), `${lang} lacks "${k}"`);
  }
  for (const code of CODES) {
    assert.match(swift, new RegExp(`case "${code}"`), `RelayInputError.swift lacks ${code}`);
    assert.match(cs, new RegExp(`"${code}"`), `RelayParts.cs lacks ${code}`);
    for (const lang of ["en-US", "zh-Hans", "zh-Hant"]) {
      assert.match(read(`app-win/src/OpenSkydive.Win/Strings/${lang}/Resources.resw`), new RegExp(`name="Relay_Err_${code}"`), `${lang} lacks ${code}`);
    }
  }
});
