// The OpenSkydive app's own channel to the service (docs/clients/pairing.md): approving a pairing, the paired list,
// revoking, opening the command bar for a paired app and reporting the bar's state. Paired apps and other local
// programs must not reach it, or a requester could approve itself; the app proves itself with the key in
// <state>/ui-key.json ({key}, owner-only, created by the service), sent as X-OpenSkydive-UI-Key.
//   GET /ui/stream   SSE for the app: {type:"pair"|"pair_closed"|"bar_open"}; nothing is replayed, so a reconnecting
//                    app never reopens a bar or a pairing window that is gone
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "../runtime-file.js";
import { ApiError } from "./guard.js";

export const UI_KEY_FILE = "ui-key.json";

/** The app's key: read from the state folder, or created there (64 hex characters) on first start. */
export function uiKey(dir, { write = writeAtomic } = {}) {
  const file = join(dir, UI_KEY_FILE);
  try {
    const k = JSON.parse(readFileSync(file, "utf8"))?.key;
    if (/^[0-9a-f]{64}$/.test(k)) return k;
  } catch { /* create it */ }
  const k = randomBytes(32).toString("hex");
  write(file, { schema: 1, key: k });
  return k;
}

export function checkUiKey(req, key) {
  const got = Buffer.from(String(req.headers["x-openskydive-ui-key"] ?? ""), "utf8");
  const want = Buffer.from(key, "utf8");
  if (got.length !== want.length || !timingSafeEqual(got, want)) throw new ApiError(403, "ui_key_required", "Only the OpenSkydive app may call this");
}

export class UiChannel {
  constructor() { this.streams = new Set(); }

  get connected() { return this.streams.size > 0; }

  open(req, res) {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    res.write(": openskydive ui\n\n");
    this.streams.add(res);
    const beat = setInterval(() => res.write(": ping\n\n"), 15_000);
    beat.unref?.();
    req.on("close", () => { clearInterval(beat); this.streams.delete(res); });
  }

  /** Sends to the app windows connected now; returns how many got it. */
  cast(ev) {
    for (const res of this.streams) res.write(`data: ${JSON.stringify(ev)}\n\n`);
    return this.streams.size;
  }
}
