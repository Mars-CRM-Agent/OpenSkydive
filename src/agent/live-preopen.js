// A Mars-Live socket opened while the live gate still judges a voice-direct take (voice-direct.js), so the session
// that a "yes" starts skips the connection's handshake. Only the socket opens: no setup is sent, and the account's
// relay connects the upstream model only after a setup arrives (it waits for one 15 s, then closes with 1013), so a
// socket closed for talk reaches no model, runs no generation and is billed nothing (Mars-Live bills each
// generation's usage). The run's brain takes it on its first connect (realtime.js); a socket that closed meanwhile
// is dropped and a new one opens as before.
import { resolveApiKey } from "../config.js";

/** An opening socket to the hosted Mars-Live for provider `cfg`, or null for any other provider. */
export function preopenLive(cfg) {
  if (cfg?.realtime !== "mars-live" || !cfg.baseUrl || typeof globalThis.WebSocket !== "function") return null;
  try { return new WebSocket(cfg.baseUrl, { headers: { authorization: `Bearer ${resolveApiKey(cfg) ?? ""}` } }); } catch { return null; }
}

/** The brain's preopened socket when it is still usable (connecting or open), else null (closed ones are dropped). */
export function takePreopen(brain) {
  const ws = brain.preopen;
  brain.preopen = null;
  if (ws && ws.readyState <= 1) return ws;
  try { ws?.close(); } catch { /* gone */ }
  return null;
}

/** Resolves once `ws` is open (at once when it already is). */
export function whenOpen(ws, name) {
  if (ws.readyState === 1) return Promise.resolve();
  return new Promise((ok, fail) => {
    ws.onopen = ok;
    ws.onerror = () => fail(new Error(`${name}: websocket failed`));
    ws.onclose = () => fail(new Error(`${name}: websocket failed`));
  });
}
