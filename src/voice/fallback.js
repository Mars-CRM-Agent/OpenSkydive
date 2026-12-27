// Cloud first, on-device fallback: a take on Mars Voice (mars.js) that also names an on-device model
// (/voice/stream?model=mars&fallback=auto|<id>) moves to that model, in the same take, when Mars Voice cannot
// serve it: refused at the start (signed out, no plan, credits used up, a refusal still remembered), an error
// mid-take (the network dropped, the server failed), no connection to the server within NO_CONNECT_MS of speech
// (a hung network), or no end within FINISH_MS of the app's "Done". Text is not a liveness signal: measured on
// 2026-12-21, Mars Voice's first interim text comes 3.7-4.9 s after speech starts. The audio of the take is kept (up to KEEP_SECONDS),
// so the on-device model hears everything after the last text Mars Voice settled: no words are lost and none
// come twice. The app gets one {notice} frame naming the model, then the usual results; text already
// delivered stays. `auto` picks the best installed model (FALLBACK_ORDER); with none installed the take runs
// on Mars Voice alone and the default fallback model starts downloading, so the next take has one.
import { totalmem } from "node:os";
import { openMarsVoice } from "./mars.js";

export const NO_CONNECT_MS = 3000;
export const FINISH_MS = 6000;
const KEEP_SECONDS = 120;
const RATE = 16000;
// Best first: measured on the mixed Chinese-English command set (bench/asr-edge, docs/voice-fallback.md).
export const FALLBACK_ORDER = ["qwen3-asr-0.6b", "x-asr-zh-en-offline", "x-asr-zh-en", "sense-voice", "whisper-turbo", "zipformer-zh-14m", "whisper-base", "parakeet-110m-en"];
// What auto downloads when nothing is installed: Qwen3-ASR (879 MB, about 2 GB loaded) on a computer with 16 GB
// or more, else the X-ASR whole-sentence model (136 MB, about 0.7 GB loaded).
export const defaultFallback = (memory = totalmem()) => (memory >= 15.5 * 2 ** 30 ? "qwen3-asr-0.6b" : "x-asr-zh-en-offline");
export const NOTICE = "Mars Voice is unavailable: using the on-device model";

/** The installed model a `fallback` parameter names, or null; "auto" may start installing the default. */
export function pickFallback(voice, wanted, log = () => {}, memory = totalmem()) {
  if (!voice || !wanted || wanted === "off") return null;
  const listed = voice.list();
  const ok = (id) => listed.models.some((m) => m.id === id && m.installed);
  if (wanted !== "auto") return ok(wanted) ? wanted : null;
  const found = FALLBACK_ORDER.find(ok) ?? listed.models.find((m) => m.installed)?.id ?? null;
  if (!found && listed.runtime.supported && !listed.models.some((m) => m.state === "downloading")) {
    const id = defaultFallback(memory);
    log(`voice: no on-device fallback installed; downloading ${id}`);
    try { voice.install(id); } catch (e) { log(`voice: fallback download refused: ${e.message}`); }
  }
  return found;
}

/**
 * Opens a take on Mars Voice that moves to on-device model `fallbackId` when Mars Voice fails. Resolves with
 * { feed, done, close } like VoiceModels.open. `hotwords`: the on-device model's word list (routes.js), else the
 * `phrases` query. `openMars` and `now` are for tests.
 */
export async function openWithFallback({ account, params, hotwords, voice, fallbackId, onResult, log = () => {}, openMars = openMarsVoice, now = Date.now }) {
  const kept = []; // Float32Array chunks of the whole take
  let keptSamples = 0, settledAt = 0; // sample index up to which Mars Voice delivered settled text
  let mars = null, local = null, switching = null, finished = false, closed = false;
  let timer = null, doneAt = 0;
  const emit = (r) => { if (!closed) onResult(r); };

  const toLocal = (why) => {
    if (switching || closed) return switching;
    log(`voice: Mars Voice → on-device ${fallbackId} (${why})`);
    clearInterval(timer);
    mars?.close();
    mars = null;
    emit({ type: "notice", message: NOTICE, model: fallbackId, reason: why });
    switching = voice.open(fallbackId, (r) => emit(r), { hotwords: hotwords ?? params.get("phrases") ?? "" }).then((s) => {
      if (closed) { s.close(); return; }
      local = s;
      let at = 0;
      for (const c of kept) { if (at + c.length > settledAt) s.feed(at >= settledAt ? c : c.subarray(settledAt - at)); at += c.length; }
      if (finished) s.done();
    }, (e) => emit({ type: "error", message: e.message }));
    return switching;
  };

  const fromMars = (r) => {
    if (switching) return;
    if (r.type === "error") { toLocal(`error: ${r.message}`); return; }
    if (r.is_final && r.text) settledAt = keptSamples;
    emit(r);
  };

  try {
    mars = await openMars(account, params, fromMars, log);
  } catch (e) {
    await toLocal(`refused: ${e.message}`);
    return handle();
  }
  timer = setInterval(() => {
    if (switching) return;
    const burst = mars?.burst;
    if (burst && burst.socket?.connected === false && now() - burst.opened > NO_CONNECT_MS) toLocal("no connection");
    else if (doneAt && now() - doneAt > FINISH_MS) toLocal("no end");
  }, 250);
  timer.unref?.();
  return handle();

  function handle() {
    return {
      feed(samples) {
        if (closed || finished) return;
        const c = Float32Array.from(samples);
        kept.push(c);
        keptSamples += c.length;
        while (keptSamples - kept[0].length > KEEP_SECONDS * RATE && kept.length > 1) {
          const gone = kept.shift().length;
          keptSamples -= gone; settledAt = Math.max(0, settledAt - gone);
        }
        if (local) local.feed(c); else if (!switching) mars.feed(c);
      },
      done() {
        if (finished) return;
        finished = true;
        doneAt = now();
        if (local) local.done(); else if (!switching) mars.done();
      },
      close() {
        closed = true;
        clearInterval(timer);
        mars?.close();
        local?.close();
      },
    };
  }
}
