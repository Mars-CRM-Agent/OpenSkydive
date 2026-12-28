// One recorded take heard the way the apps hear it: PCM16 WAV -> 100 ms Float32 frames in real time to
// /voice/stream?model=mars (Mars Voice), 2.5 s of quiet after it, each partial to POST /agent/early. Resolves the final
// text ("" when nothing was recognized). Same as bench/live-gate's e2e (PR #267).
import { readFileSync } from "node:fs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function hear(base, port, take, file, post) {
  const wav = readFileSync(file), at = wav.indexOf("data", 12); // `say` writes an FLLR chunk first
  const pcm = wav.subarray(at + 8, at + 8 + wav.readUInt32LE(at + 4));
  const ws = new WebSocket(`ws://127.0.0.1:${port}/voice/stream?model=mars&locale=zh-CN`);
  ws.binaryType = "arraybuffer";
  const finals = [];
  let partial = "";
  const joined = () => [...finals, partial].filter(Boolean).join("");
  const done = new Promise((ok) => {
    ws.onmessage = (m) => {
      const r = JSON.parse(m.data);
      if (r.error) { ok(""); return; }
      if (r.is_final) { if (r.text) finals.push(r.text); partial = ""; } else partial = r.text ?? "";
      if (r.text) post("/agent/early", { take: take.name, text: joined() }).catch(() => {});
      if (r.is_eof) ok(finals.join(""));
    };
    ws.onclose = () => ok(finals.join(""));
    ws.onerror = () => ok(finals.join(""));
  });
  await new Promise((ok, no) => { ws.onopen = ok; setTimeout(() => no(new Error("voice stream did not open")), 10000); });
  const frame = 3200; // 100 ms of 16 kHz PCM16
  for (let i = 0; i < pcm.length; i += frame) {
    const s = pcm.subarray(i, i + frame), f = new Float32Array(s.length >> 1);
    for (let k = 0; k < f.length; k++) f[k] = s.readInt16LE(k * 2) / 32768;
    ws.send(f.buffer);
    await sleep(100);
  }
  for (let i = 0; i < 25; i++) { ws.send(new Float32Array(1600).buffer); await sleep(100); }
  ws.send("Done");
  return Promise.race([done, sleep(20000).then(() => finals.join(""))]);
}
