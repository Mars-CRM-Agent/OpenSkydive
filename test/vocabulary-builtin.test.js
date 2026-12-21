import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PRODUCT } from "../bench/asr/vocab.js";

// The product words every voice take expects (Mars was heard as "mac") are in both apps' built-in vocabulary,
// which reaches Doubao as hotwords and Mars Voice as phrases; bench/asr scores them.
test("both apps expect the product words", () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  const mac = read("app/Sources/OpenSkydive/Vocabulary.swift").split("builtIn = [")[1].split("]")[0];
  const win = read("app-win/src/OpenSkydive.Win/CommandBar/Vocabulary.cs").split("BuiltIn =")[1].split("];")[0];
  for (const w of PRODUCT) {
    assert.ok(mac.includes(`"${w}"`), `macOS lacks ${w}`);
    assert.ok(win.includes(`"${w}"`), `Windows lacks ${w}`);
  }
});
