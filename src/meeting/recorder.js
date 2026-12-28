// Crash-safe two-track meeting recorder (16 kHz mono Int16 LE PCM + append-only journal.jsonl).
// Keeps "me" and "remote" separate on disk, fills silence across disconnect/reconnect gaps,
// and reconstructs valid RIFF WAV files on finalize() or after a mid-recording crash via recover().
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const SAMPLE_RATE = 16_000;
export const CHANNELS = 1;
export const BYTES_PER_SAMPLE = 2;
const TRACKS = ["me", "remote"];

export function float32ToPcm16(samples) {
  const buf = Buffer.allocUnsafe(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(s * 32767), i * 2);
  }
  return buf;
}

export function wavHeader(pcmBytes, sampleRate = SAMPLE_RATE, channels = CHANNELS, bitsPerSample = 16) {
  const h = Buffer.alloc(44);
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);
  h.write("RIFF", 0, "ascii");
  h.writeUInt32LE(36 + pcmBytes, 4);
  h.write("WAVE", 8, "ascii");
  h.write("fmt ", 12, "ascii");
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(byteRate, 28);
  h.writeUInt16LE(blockAlign, 32);
  h.writeUInt16LE(bitsPerSample, 34);
  h.write("data", 36, "ascii");
  h.writeUInt32LE(pcmBytes, 40);
  return h;
}

function wrapPcmFile(pcmPath, wavPath) {
  const raw = existsSync(pcmPath) ? readFileSync(pcmPath) : Buffer.alloc(0);
  const aligned = raw.length - (raw.length % BYTES_PER_SAMPLE);
  const pcm = aligned === raw.length ? raw : raw.subarray(0, aligned);
  writeFileSync(wavPath, Buffer.concat([wavHeader(pcm.length), pcm]));
  return { wavPath, pcmBytes: pcm.length, durationMs: Math.round((pcm.length / BYTES_PER_SAMPLE / SAMPLE_RATE) * 1000) };
}

export class MeetingRecorder {
  constructor(dir) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true });
    this.journalPath = join(dir, "journal.jsonl");
    this.bytes = { me: 0, remote: 0 };
    this.gaps = { me: 0, remote: 0 };
    this.closed = false;
    for (const track of TRACKS) {
      const p = this.pcmPath(track);
      if (!existsSync(p)) writeFileSync(p, Buffer.alloc(0));
    }
    this.logEvent({ type: "start" });
  }

  pcmPath(track) {
    if (!TRACKS.includes(track)) throw new Error(`invalid track: ${track}`);
    return join(this.dir, `${track}.pcm`);
  }

  appendPcm(track, pcmBuffer) {
    if (this.closed || !pcmBuffer?.length) return;
    appendFileSync(this.pcmPath(track), pcmBuffer);
    this.bytes[track] += pcmBuffer.length;
  }

  appendFloat32(track, samples) {
    if (this.closed || !samples?.length) return;
    this.appendPcm(track, float32ToPcm16(samples));
  }

  fillGap(track, gapMs) {
    if (this.closed || !(gapMs > 0)) return 0;
    const frames = Math.round((SAMPLE_RATE * gapMs) / 1000);
    if (frames <= 0) return 0;
    const silence = Buffer.alloc(frames * BYTES_PER_SAMPLE);
    appendFileSync(this.pcmPath(track), silence);
    this.bytes[track] += silence.length;
    this.gaps[track] += 1;
    this.logEvent({ type: "gap", track, gapMs, frames });
    return frames;
  }

  logEvent(event) {
    appendFileSync(this.journalPath, `${JSON.stringify({ ts: new Date().toISOString(), ...event })}\n`);
  }

  finalize() {
    if (!this.closed) {
      this.closed = true;
      this.logEvent({ type: "stop", bytes: { ...this.bytes }, gaps: { ...this.gaps } });
    }
    return MeetingRecorder.recover(this.dir);
  }

  static recover(dir) {
    if (!existsSync(dir)) throw new Error(`meeting directory not found: ${dir}`);
    const me = wrapPcmFile(join(dir, "me.pcm"), join(dir, "me.wav"));
    const remote = wrapPcmFile(join(dir, "remote.pcm"), join(dir, "remote.wav"));
    const journalPath = join(dir, "journal.jsonl");
    const events = existsSync(journalPath)
      ? readFileSync(journalPath, "utf8").split("\n").filter(Boolean).map((line) => {
          try { return JSON.parse(line); } catch { return null; }
        }).filter(Boolean)
      : [];
    const transcript = events.filter((e) => e.type === "transcript" && e.isFinal);
    return { dir, me, remote, eventsCount: events.length, transcript };
  }
}
