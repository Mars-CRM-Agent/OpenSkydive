// The microphone as the app's recognizer received it, from the WebSocket frames the app sends to /voice/stream
// (16 kHz mono Float32, LocalASR.swift; Mars Voice uses the same stream). proxy.js feeds every client frame here and
// this writes 16-bit PCM to <file>, padded with silence so sample N is N/16000 s after the tap opened: the trial marks
// in the proxy's log line up with it. With echo cancellation on this is the cancelled signal, which a recording
// from outside the app could not show (and an ssh-started recorder has no microphone permission on macOS).
import { closeSync, openSync, writeSync } from "node:fs";

const RATE = 16000;

export class MicTap {
  constructor(file) {
    this.fd = openSync(file, "w");
    this.t0 = Date.now();
    this.written = 0;
  }

  /** A parser for one client socket: call it with each chunk the socket sends. */
  reader() {
    let buf = Buffer.alloc(0);
    return (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        const f = frame(buf);
        if (!f) return;
        buf = buf.subarray(f.size);
        if (f.opcode === 2) this.samples(f.payload);
      }
    };
  }

  samples(payload) {
    const due = Math.floor(((Date.now() - this.t0) / 1000) * RATE);
    const n = payload.length >> 2;
    if (due - n - this.written > RATE / 5) this.pad(due - n - this.written); // a gap between takes
    const out = Buffer.alloc(n * 2);
    for (let i = 0; i < n; i++) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(payload.readFloatLE(i * 4) * 32767))), i * 2);
    writeSync(this.fd, out);
    this.written += n;
  }

  pad(n) {
    writeSync(this.fd, Buffer.alloc(n * 2));
    this.written += n;
  }

  close() { try { closeSync(this.fd); } catch { /* closed */ } }
}

/** One WebSocket frame from the start of `b` (client frames are masked), or null until it is complete. */
function frame(b) {
  if (b.length < 2) return null;
  const opcode = b[0] & 0x0f, masked = b[1] & 0x80;
  let len = b[1] & 0x7f, at = 2;
  if (len === 126) { if (b.length < 4) return null; len = b.readUInt16BE(2); at = 4; }
  else if (len === 127) { if (b.length < 10) return null; len = Number(b.readBigUInt64BE(2)); at = 10; }
  const key = masked ? b.subarray(at, at + 4) : null;
  if (masked) at += 4;
  if (b.length < at + len) return null;
  const payload = Buffer.from(b.subarray(at, at + len));
  if (key) for (let i = 0; i < payload.length; i++) payload[i] ^= key[i & 3];
  return { opcode, payload, size: at + len };
}
