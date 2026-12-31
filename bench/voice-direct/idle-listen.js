#!/usr/bin/env node
// What a minute of listening to an empty room costs on voice-direct's full-duplex listener (src/agent/audio.js):
// streams silence (16 kHz PCM16, 40 ms frames, real time) to WS /agent/audio?ptt=1 of a running service for
// `--seconds`, `--n` times, and reads the account's credits through that service before and after.
//   node bench/voice-direct/idle-listen.js --port <service port> [--seconds 60] [--n 2]
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const port = Number(arg("port")), seconds = Number(arg("seconds", 60)), n = Number(arg("n", 2));
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const used = async () => {
  const r = await fetch(`http://127.0.0.1:${port}/account/refresh`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  return Number((await r.json()).credits?.used ?? NaN);
};
const before = await used();
const sessions = [];
for (let i = 0; i < n; i++) {
  console.log(`第 ${i + 1}/${n} 步 ${seconds} s of silence`);
  const ws = new WebSocket(`ws://127.0.0.1:${port}/agent/audio?ptt=1`);
  const got = [];
  ws.onmessage = (m) => { try { got.push(JSON.parse(String(m.data)).type); } catch { /* binary */ } };
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = () => fail(new Error("no socket")); });
  const frame = Buffer.alloc(1280), t0 = Date.now();
  for (let k = 0; Date.now() - t0 < seconds * 1000; k++) { ws.send(frame); await sleep(Math.max(0, t0 + (k + 1) * 40 - Date.now())); }
  ws.send("Done");
  await sleep(3000);
  try { ws.close(); } catch { /* gone */ }
  sessions.push([...new Set(got)]);
}
await sleep(5000); // receipts land a moment later
const after = await used();
console.log(JSON.stringify({ n, seconds, messages: sessions, credits_before: before, credits_after: after, delta: +(after - before).toFixed(3), per_minute: +((after - before) / (n * seconds / 60)).toFixed(3) }));
