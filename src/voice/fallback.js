// Cloud first, on-device fallback: a take on Mars Voice (mars.js) that also names an on-device model
// (/voice/stream?model=mars&fallback=auto|<id>) moves to that model, in the same take, when Mars Voice cannot
// serve it: refused at the start (signed out, no plan, credits used up, a refusal still remembered), an error
// mid-take (the network dropped, the server failed), no answer within NO_REPLY_MS of speech reaching the
// server, or no end within FINISH_MS of the app's "Done". The audio of the take is kept (up to KEEP_SECONDS),
// so the on-device model hears everything after the last text Mars Voice settled: no words are lost and none
// come twice. The app gets one {notice} frame naming the model, then the usual results; text already
// delivered stays. `auto` picks the best installed model (FALLBACK_ORDER); with none installed the take runs
// on Mars Voice alone and the default fallback model starts downloading, so the next take has one.
import { openMarsVoice } from "./mars.js";

export const NO_REPLY_MS = 3000;
export const FINISH_MS = 6000;
const KEEP_SECONDS = 120;
const RATE = 16000;
// Best first: measured on the mixed Chinese-English command set (bench/asr-edge, docs/voice-fallback.md).
export const FALLBACK_ORDER = ["sense-voice", "x-asr-zh-en", "whisper-turbo", "zipformer-zh-14m", "whisper-base", "parakeet-110m-en"];
export const DEFAULT_FALLBACK = "sense-voice";
export const NOTICE = "Mars Voice is unavailable: using the on-device model";

/** The installed model a `fallback` parameter names, or null; "auto" may start installing the default. */
export function pickFallback(voice, wanted, log = () => {}) {
  if (!voice || !wanted || wanted === "off") return null;
  const listed = voice.list();
  const ok = (id) => listed.models.some((m) => m.id === id && m.installed);
  if (wanted !== "auto") return ok(wanted) ? wanted : null;
  const found = FALLBACK_ORDER.find(ok) ?? listed.models.find((m) => m.installed)?.id ?? null;
  if (!found && listed.runtime.supported && !listed.models.some((m) => m.state === "downloading")) {
    log(`voice: no on-device fallback installed; downloading ${DEFAULT_FALLBACK}`);
    try { voice.install(DEFAULT_FALLBACK); } catch (e) { log(`voice: fallback download refused: ${e.message}`); }
  }
  return found;
}

/**
 * Opens a take on Mars Voice that moves to on-device model `fallbackId` when Mars Voice fails. Resolves with
 * { feed, done, close } like VoiceModels.open. `openMars` and `now` are for tests.
 */
export async function openWithFallback({ account, params, voice, fallbackId, onResult, log = () => {}, openMars = openMarsVoice, now = Date.now }) {
  const kept = []; // Float32Array chunks of the whole take
  let keptSamples = 0, settledAt = 0; // sample index up to which Mars Voice delivered settled text
  let mars = null, local = null, switching = null, finished = false, closed = false;
  let lastReply = now(), timer = null, doneAt = 0;
  const emit = (r) => { if (!closed) onResult(r); };

  const toLocal = (why) => {
    if (switching || closed) return switching;
    log(`voice: Mars Voice → on-device ${fallbackId} (${why})`);
    clearInterval(timer);
    mars?.close();
    mars = null;
    emit({ type: "notice", message: NOTICE, model: fallbackId, reason: why });
    switching = voice.open(fallbackId, (r) => emit(r)).then((s) => {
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
    lastReply = now();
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
    if (burst && now() - Math.max(burst.opened, lastReply) > NO_REPLY_MS) toLocal("no answer");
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
