// Doubao streaming ASR 2.0 (Volcengine, v3 sauc) for the bench: the same request the apps send (DoubaoASR.swift,
// DoubaoAsr.cs), with hotwords as request.corpus.context. Key: DOUBAO_API_KEY (an X-Api-Key of the speech console).
import { randomUUID } from "node:crypto";
import { connectWebSocket } from "../../src/voice/ws.js";

const URL_ = "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async";

function frame(type, flags, json, payload) {
  const head = Buffer.from([0x11, (type << 4) | flags, json ? 0x10 : 0x00, 0x00]);
  const size = Buffer.alloc(4); size.writeUInt32BE(payload.length);
  return Buffer.concat([head, size, payload]);
}

/** Opens a stream; `onText(text, final)` per answer. Returns { send(pcm16 Buffer), end() }. */
export async function openDoubao(key, hotwords, onText, onEnd) {
  const ws = await connectWebSocket(URL_, { headers: {
    "X-Api-Key": key, "X-Api-Resource-Id": "volc.seedasr.sauc.duration",
    "X-Api-Request-Id": randomUUID(), "X-Api-Connect-Id": randomUUID(),
  } });
  const req = { model_name: "bigmodel", enable_itn: true, enable_punc: true, enable_ddc: true, enable_nonstream: true,
    show_utterances: true, end_window_size: 1000, result_type: "full" };
  if (hotwords.length) req.corpus = { context: JSON.stringify({ hotwords: hotwords.map((word) => ({ word })) }) };
  const config = { user: { uid: "openskydive-bench" }, audio: { format: "pcm", rate: 16000, bits: 16, channel: 1 }, request: req };
  ws.sendBinary(frame(1, 0, true, Buffer.from(JSON.stringify(config))));
  ws.on("message", (data) => {
    if (typeof data === "string") return;
    const b = Buffer.from(data);
    const type = b[1] >> 4, flags = b[1] & 15;
    if (type === 15) { onEnd(`error ${b.readUInt32BE(4)} ${b.subarray(12).toString()}`); ws.close(); return; }
    if (type !== 9) return;
    const at = flags & 1 ? 8 : 4;
    const size = b.readUInt32BE(at);
    let m = {};
    try { m = JSON.parse(b.subarray(at + 4, at + 4 + size).toString()); } catch { /* not JSON */ }
    const text = m.result?.text ?? "";
    onText(text, Boolean(m.result?.utterances?.some((u) => u.definite)));
    if (flags & 2) { onEnd(null); ws.close(); }
  });
  ws.on("close", () => onEnd("closed"));
  return {
    send: (pcm) => ws.sendBinary(frame(2, 0, false, pcm)),
    end: () => ws.sendBinary(frame(2, 2, false, Buffer.alloc(0))),
  };
}
