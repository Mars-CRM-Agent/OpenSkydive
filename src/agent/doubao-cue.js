// The spoken start signal of a Doubao realtime turn (doubao.js). Seed-Realtime starts a reply only on speech:
// a user text item (conversation.item.create) is kept as history but answers nothing, and the API has no
// response.create (it is refused as an unknown event; both measured 2026-12-20). So the task travels as text in
// the session instructions, and a short spoken phrase starts the reply. The phrase ships as a recording,
// doubao-cue.wav ("请继续。", 16 kHz mono s16le), made once with Doubao speech synthesis 2.0: OpenSkydive never uses
// the system's speech synthesizer, not even for this (founder 2026-12-22).
// A provider may name its own clip instead: `"cue": "/path/to/clip.wav"` (16 kHz mono 16-bit PCM WAV).
import { readFileSync } from "node:fs";

export const CUE_ZH = "请继续。";
export const CUE_FILE = new URL("./doubao-cue.wav", import.meta.url);

// The PCM samples of a RIFF WAV file (the bytes after its data chunk header).
export function wavPcm(buf) {
  for (let i = 12; i + 8 <= buf.length;) {
    const id = buf.toString("ascii", i, i + 4);
    const size = buf.readUInt32LE(i + 4);
    if (id === "data") return buf.subarray(i + 8, i + 8 + size);
    i += 8 + size + (size & 1);
  }
  throw new Error("not a WAV file: no data chunk");
}

// 16 kHz mono s16le samples of the start signal: the provider's own clip, else the shipped one.
export function cuePcm({ file } = {}) {
  return Promise.resolve().then(() => wavPcm(readFileSync(file ?? CUE_FILE))).catch((e) => { throw new Error(`doubao: no start signal: ${e.message}`); });
}
