// Qwen3-ASR in the local catalog: its folder is recognised without tokens.txt, and the app's vocabulary reaches it
// as a clean hotword list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectModel } from "../src/voice/detect.js";
import { hotwordList } from "../src/voice/models.js";
import { MODELS } from "../src/voice/catalog.js";

test("hotwordList keeps distinct words with ASCII commas, at most 100", () => {
  assert.equal(hotwordList(" Mars, Orca，OpenSkydive;Mars\n相册 "), "Mars,Orca,OpenSkydive,相册");
  assert.equal(hotwordList(""), "");
  assert.equal(hotwordList(Array.from({ length: 150 }, (_, i) => `w${i}`).join(",")).split(",").length, 100);
});

test("a Qwen3-ASR folder is an offline model that takes hotwords", () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-qwen3-"));
  try {
    mkdirSync(join(dir, "tokenizer"));
    for (const f of ["conv_frontend.onnx", "encoder.int8.onnx", "decoder.int8.onnx", "tokenizer/vocab.json", "tokenizer/merges.txt"]) writeFileSync(join(dir, f), "x");
    const d = detectModel(dir, "qwen3-asr");
    assert.equal(d.mode, "offline");
    assert.equal(d.hotwords, "qwen3Asr");
    assert.equal(d.modelConfig.qwen3Asr.tokenizer, join(dir, "tokenizer"));
    assert.match(d.modelConfig.qwen3Asr.encoder, /encoder\.int8\.onnx$/);
    rmSync(join(dir, "tokenizer", "vocab.json"));
    assert.equal(detectModel(dir, "qwen3-asr"), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("an X-ASR whole-sentence folder runs offline as a transducer", () => {
  const dir = mkdtempSync(join(tmpdir(), "osd-xasr-"));
  try {
    for (const f of ["tokens.txt", "encoder-epoch-99-avg-1.int8.onnx", "decoder-epoch-99-avg-1.onnx", "joiner-epoch-99-avg-1.int8.onnx"]) writeFileSync(join(dir, f), "x");
    const d = detectModel(dir, "transducer-offline");
    assert.equal(d.mode, "offline");
    assert.match(d.modelConfig.transducer.joiner, /joiner/);
    assert.equal(detectModel(dir).mode, "online"); // without the catalog's engine it is taken for streaming
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the catalog pins Qwen3-ASR by size and checksum", () => {
  const q = MODELS.find((m) => m.id === "qwen3-asr-0.6b");
  assert.equal(q.engine, "qwen3-asr");
  assert.match(q.sha256, /^[0-9a-f]{64}$/);
  assert.ok(q.size > 800e6);
});
