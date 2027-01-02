// HTTP STT backend (fork 2027-01-01): recognition on a resident front (voice-api on the Mac Studio,
// OPENSKYDIVE_STT_URL / config agent.sttUrl) instead of the local sherpa-onnx worker. The stream keeps the
// worker's contract (src/voice/models.js open()): feed(Float32Array 16 kHz mono), done(), close(); results
// go to onResult in the worker's shape. Batch mode, like the offline models: the take is buffered, and on
// done() the whole of it is converted to PCM16 LE and POSTed to the front, which answers {"text",
// "is_final"}. No partials — the same shape whisper and sense-voice have.

/** Float32 samples in [-1, 1] as PCM16 little-endian bytes (clamped, rounded). */
export function float32ToPcm16(samples) {
  const out = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] || 0));
    out.writeInt16LE(Math.round(s * (s < 0 ? 32768 : 32767)), i * 2);
  }
  return out;
}

/**
 * A recognition stream on the HTTP front `url`: raw POST of PCM16 LE 16 kHz mono, a JSON {"text"} answer.
 * onResult gets the worker's result shape ({text, is_final, is_eof}); a failure comes as {type: "error"}.
 */
export function openHttpStt({ url, onResult, fetch = globalThis.fetch, timeoutMs = 30_000 }) {
  const parts = [];
  let finished = false;
  let partialBusy = false;
  let buffered = 0;
  let segment = 0;
  let lastPartialText = null;
  let stableSent = false;
  const post = async (pcm, isFinal) => {
    let res;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: pcm,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      onResult({ type: "error", message: `stt: ${e.message}` });
      return;
    }
    if (!res.ok) { onResult({ type: "error", message: `stt: http ${res.status}` }); return; }
    const data = await res.json().catch(() => null);
    const text = String(data?.text ?? "");
    if (!isFinal && text && text === lastPartialText) {
      // Stable text: the speaker paused — deliver it as a final segment so the
      // app sends the utterance now instead of waiting for the next silence.
      // Once only per distinct text: repeated finals would duplicate the segment.
      if (!stableSent) {
        stableSent = true;
        segment++;
        onResult({ text, segment, is_final: true, is_eof: false });
      }
      return;
    }
    if (!isFinal) { lastPartialText = text; stableSent = false; }
    onResult({ text, segment, is_final: isFinal, is_eof: isFinal });
  };
  return {
    feed(samples) {
      if (finished) return;
      parts.push(float32ToPcm16(samples));
      buffered += samples.length;
      // Live partials: every ~1 s of buffered audio, POST what we have so far (buffer kept for the final).
      // Stop once a stable final went out: further partials only re-decode the same take and
      // reset the app's silence timer, delivering the phrase again and again.
      if (buffered >= 16000 && !partialBusy && !stableSent) {
        partialBusy = true;
        const snapshot = Buffer.concat(parts);
        post(snapshot, false).finally(() => { partialBusy = false; });
        buffered = 0;
      }
    },
    async done() {
      if (finished) return;
      finished = true;
      const pcm = Buffer.concat(parts);
      parts.length = 0;
      if (!pcm.length) { onResult({ text: "", is_final: true, is_eof: true }); return; }
      await post(pcm, true);
    },
    close() { finished = true; parts.length = 0; },
  };
}