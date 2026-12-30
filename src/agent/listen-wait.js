// Realtime audio that waits for speech (WS /agent/audio?wait=1, audio.js). Voice mode the app starts by itself when
// it opens (Settings > Voice) can listen to an empty room for hours, and a Gemini Live session is billed for every
// second of audio it is sent. So the listener's session (listener.js) opens only once the voice activity gate that
// keeps Mars Voice from billing silence (voice/gate.js: 160 ms of voiced frames in 300 ms, so a key click or a
// cough does not count) hears speech, and gets the 0.8 s before it, so the first word is whole. After 30 s without
// speech the session closes; the next speech opens a new one. A take the user starts (voice key, mic button) does
// not wait.
import { SpeechGate, SHARED } from "../voice/gate.js";

export const IDLE_MS = 30000;
const PRE_ROLL_MS = 800;

const ms = (pcm) => (pcm.length >> 1) / 16; // PCM16 at 16 kHz
const toFloat = (raw) => Float32Array.from({ length: raw.length >> 1 }, (_, i) => raw.readInt16LE(i * 2) / 32768);

export class SpeechWait {
  constructor(listener, { gate = new SpeechGate(SHARED), now = Date.now, log = () => {} } = {}) {
    Object.assign(this, { listener, gate, now, log, ring: [], ringMs: 0, heardAt: 0 });
  }

  // `raw`: a microphone chunk (PCM16 LE); `pcm`: the same after gain, what the listener hears.
  audio(raw, pcm) {
    let start = false;
    this.gate.push(toFloat(raw), (_, event) => { if (event === "start") start = true; });
    const t = this.now();
    if (start || this.gate.speaking) this.heardAt = t;
    if (start && !this.listener.awake) {
      this.log("voice: realtime audio heard speech, opening a Live session");
      this.listener.wake();
      for (const p of this.ring) this.listener.audio(p);
      this.ring = [];
      this.ringMs = 0;
    }
    if (this.listener.awake) {
      if (t - this.heardAt > IDLE_MS) {
        this.listener.sleep();
        this.log(`voice: realtime audio quiet for ${IDLE_MS / 1000} s, Live session closed`);
      } else return this.listener.audio(pcm);
    }
    this.ring.push(pcm);
    this.ringMs += ms(pcm);
    while (this.ring.length > 1 && this.ringMs - ms(this.ring[0]) >= PRE_ROLL_MS) this.ringMs -= ms(this.ring.shift());
  }
}
