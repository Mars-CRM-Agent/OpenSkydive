// Live video: open the Gemini Live WebSocket while the user is still speaking, so the first turn of the task does
// not wait for the handshake (measured 2026-12-24 on gemini-3.1-flash-live-preview: 2.3 s on the Windows test PC,
// 1.1-1.4 s on the Macs, all of it before the first sound; src/agent/realtime.js connect()).
// The apps post every partial text of a voice take to /agent/early (early.js); its first one warms a socket here.
// Only the handshake: no setup, frame or audio is sent, so nothing is billed or heard before the task starts.
// Only for live video on the user's own Gemini key (provider realtime "gemini-live"): Mars-Live, Doubao and every
// other planner never reach Google through this. The socket is used by the next connect() to the same URL within
// WARM_MS and closed otherwise, when the take is dropped, or when it fails; connect() then opens its own as before.
import { agentSettings, livePlanner } from "./settings.js";
import { liveUrl } from "./realtime.js";

export const WARM_MS = 20000;

export class Preconnect {
  constructor({ open = (url) => new WebSocket(url), ms = WARM_MS, log = () => {} } = {}) {
    this.open = open;
    this.ms = ms;
    this.log = log;
    this.slot = null; // {url, ws, timer}
  }

  // Starts a handshake to url unless one to the same url is open or opening.
  warm(url) {
    if (this.slot?.url === url) return false;
    this.close("another url");
    let ws;
    try { ws = this.open(url); } catch (e) { this.log(`preconnect: not opened: ${e.message}`); return false; }
    const slot = { url, ws, timer: setTimeout(() => this.close("not used in time"), this.ms) };
    slot.timer.unref?.();
    // ready: the socket once open, null once it failed or closed (the caller then opens its own).
    slot.ready = new Promise((ok) => {
      ws.onopen = () => ok(ws);
      ws.onerror = () => { ok(null); if (this.slot === slot) this.close("failed"); };
      ws.onclose = () => { ok(null); if (this.slot === slot) { clearTimeout(slot.timer); this.slot = null; } };
    });
    this.slot = slot;
    return true;
  }

  // The warm socket to url, handed over (the caller owns it) once its handshake is done; null when there is none
  // or it failed. A handshake still under way is waited for: it started earlier than a new one would.
  async take(url) {
    const s = this.slot;
    if (!s || s.url !== url) return null;
    clearTimeout(s.timer);
    this.slot = null;
    const ws = s.ws.readyState === 1 ? s.ws : await s.ready;
    if (!ws || ws.readyState !== 1) { try { s.ws.close(); } catch {} return null; }
    ws.onopen = ws.onerror = ws.onclose = null;
    return ws;
  }

  close(why) {
    const s = this.slot;
    if (!s) return;
    clearTimeout(s.timer);
    this.slot = null;
    try { s.ws.close(); } catch {}
    this.log(`preconnect: closed (${why})`);
  }
}

export const preconnect = new Preconnect();

// The live-video URL a voice take would connect to now, or null when the planner is not Gemini Live on the user's key.
export function warmTarget(rt) {
  if (typeof globalThis.WebSocket !== "function") return null;
  const settings = agentSettings(rt);
  const name = livePlanner(settings, rt.cfg.providers);
  const p = name && rt.cfg.providers.find((x) => x.name === name);
  if (!p || p.realtime !== "gemini-live" || p.video === false) return null;
  return liveUrl(p);
}

// /agent/early: the first partial of a take warms the socket; a dropped take closes it.
export function onEarly(rt, body, pool = preconnect, seen = onEarly.seen) {
  const take = String(body.take ?? "");
  if (body.drop) { if (seen.has(take)) pool.close("the take was dropped"); seen.delete(take); return; }
  if (seen.has(take)) return;
  seen.add(take);
  if (seen.size > 20) seen.delete(seen.values().next().value);
  if (rt.log) pool.log = rt.log;
  try {
    const url = warmTarget(rt);
    if (url) pool.warm(url);
  } catch (e) { rt.log?.(`preconnect: skipped: ${e.message}`); }
}
onEarly.seen = new Set();
