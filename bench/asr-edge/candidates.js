// The on-device models the bench compares: the service's catalog (src/voice/catalog.js, read from the installed
// models folder) and candidates downloaded by hand from sherpa-onnx's asr-models release into --models.
// `config(dir)` returns { mode, modelConfig } for sherpa-onnx; `hotwords` marks models that take a word list.
import { readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { detectModel } from "../../src/voice/detect.js";
import { MODELS } from "../../src/voice/catalog.js";

/** The one folder inside `dir` whose name contains `part`, or null. */
function sub(dir, part) {
  try { const n = readdirSync(dir).find((x) => x.includes(part)); return n ? join(dir, n) : null; } catch { return null; }
}

const offline = (modelConfig) => ({ mode: "offline", modelConfig });

// Candidates: folder name part (sherpa-onnx release name), how to load, licence, notes.
export const CANDIDATES = [
  { id: "qwen3-asr-0.6b", part: "qwen3-asr-0.6B-int8", name: "Qwen3-ASR 0.6B int8", license: "Apache-2.0", hotwords: true,
    config: (d) => offline({ qwen3Asr: { convFrontend: join(d, "conv_frontend.onnx"), encoder: join(d, "encoder.int8.onnx"),
      decoder: join(d, "decoder.int8.onnx"), tokenizer: join(d, "tokenizer") }, tokens: "" }) },
  { id: "funasr-nano", part: "funasr-nano-int8-2025-12-30", name: "Fun-ASR-Nano 2512 int8", license: "FunASR model licence", hotwords: true,
    config: (d) => offline({ funasrNano: { encoderAdaptor: join(d, "encoder_adaptor.int8.onnx"), llm: join(d, "llm.int8.onnx"),
      embedding: join(d, "embedding.int8.onnx"), tokenizer: join(d, "Qwen3-0.6B"), itn: 1 }, tokens: "" }) },
  { id: "fire-red-asr2-aed", part: "fire-red-asr2-zh_en-int8", name: "FireRedASR2 AED int8", license: "Apache-2.0",
    config: (d) => offline({ fireRedAsr: { encoder: join(d, "encoder.int8.onnx"), decoder: join(d, "decoder.int8.onnx") }, tokens: join(d, "tokens.txt") }) },
  { id: "fire-red-asr2-ctc", part: "fire-red-asr2-ctc-zh_en-int8", name: "FireRedASR2 CTC int8", license: "Apache-2.0",
    config: (d) => offline({ fireRedAsrCtc: { model: join(d, "model.int8.onnx") }, tokens: join(d, "tokens.txt") }) },
  { id: "sense-voice-funasr-nano", part: "sense-voice-funasr-nano-int8", name: "SenseVoice (Fun-ASR-Nano encoder) int8", license: "FunASR model licence",
    config: (d) => offline({ senseVoice: { model: join(d, "model.int8.onnx"), useInverseTextNormalization: 1 }, tokens: join(d, "tokens.txt") }) },
  { id: "paraformer-zh", part: "paraformer-zh-int8", name: "Paraformer zh int8", license: "FunASR model licence",
    config: (d) => offline({ paraformer: { model: join(d, "model.int8.onnx") }, tokens: join(d, "tokens.txt") }) },
  { id: "moonshine-base-zh", languages: ["zh"], part: "moonshine-base-zh", name: "Moonshine base zh", license: "Moonshine Community (non-commercial)",
    config: (d) => offline({ moonshine: { encoder: join(d, "encoder_model.ort"), mergedDecoder: join(d, "decoder_model_merged.ort") }, tokens: join(d, "tokens.txt") }) },
  { id: "x-asr-offline", part: "x-asr-zipformer-transducer-zh-en-punct-int8", name: "X-ASR zh-en (offline) int8", license: "Apache-2.0",
    config: (d) => offline({ transducer: { encoder: join(d, "encoder-epoch-99-avg-1.int8.onnx"), decoder: join(d, "decoder-epoch-99-avg-1.onnx"),
      joiner: join(d, "joiner-epoch-99-avg-1.int8.onnx") }, tokens: join(d, "tokens.txt") }) },
];

/** Every model found: { id, name, license, hotwords, dir, mode, modelConfig, catalog }. */
export function models(installedDir, candidatesDir) {
  const out = [];
  for (const m of MODELS) {
    const dir = join(installedDir, m.id);
    if (!existsSync(dir)) continue;
    const d = detectModel(dir, m.engine === "online" ? null : m.engine);
    if (d) out.push({ id: m.id, name: m.name, languages: m.languages.includes("mul") ? null : m.languages, license: m.license ?? null, dir, mode: d.mode, modelConfig: d.modelConfig, catalog: true });
  }
  for (const c of CANDIDATES) {
    const dir = sub(candidatesDir, c.part);
    if (dir) out.push({ id: c.id, name: c.name, languages: c.languages ?? null, license: c.license, hotwords: !!c.hotwords, dir, ...c.config(dir), catalog: false });
  }
  return out;
}
