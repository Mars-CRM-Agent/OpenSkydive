// The crash report wire format: the allowlist every pending report is checked against before it is sent.
// The apps write pending reports (app/Sources/OpenSkydive/CrashReports.swift, app-win Shell/CrashReport.cs);
// this file normalises their frames and drops anything outside the allowlist, so one odd frame never costs a
// whole batch and nothing beyond these fields leaves the machine.

export const PLATFORMS = new Set(["macos", "windows"]);
export const CHANNELS = new Set(["release", "testing"]);
export const ARCHES = new Set(["arm64", "arm", "x86_64", "x86"]);
export const KINDS = new Set(["signal", "exception"]);
export const MAX_FRAMES = 32;

const VERSION = /^[A-Za-z0-9.+\-_]{1,32}$/;
const OS_VERSION = /^[A-Za-z0-9 .()\-_]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Type names share the module alphabet; any other character (a .NET generic's backtick) becomes "_".
const TYPE = /^[A-Za-z0-9._\-$:+[\]]{1,128}$/;
const TYPE_OTHER = /[^A-Za-z0-9._\-$:+[\]]/g;
const MODULE = /^[A-Za-z0-9._\-$:+[\]]{1,128}$/;
const IMAGE_ID = /^[0-9A-Fa-f-]{1,64}$/;
const SYMBOL = /^[A-Za-z0-9_.$:<>()[\]{},~+\-*&@ `#=!|^%?]{1,256}$/;
const FILE = /^[A-Za-z0-9._\-+]{1,64}\.(swift|m|mm|c|cc|cpp|h|kt|java|ets|ts|js|cs|rs)$/;
const DAY = 86_400_000;

// The upload's top-level fields of one pending report, or null when any is outside its rule.
export function envelope(p) {
  if (!p || typeof p !== "object") return null;
  const e = { platform: p.platform, channel: p.channel, app_version: p.app_version, build: p.build, os_version: p.os_version };
  if (!PLATFORMS.has(e.platform) || !CHANNELS.has(e.channel)) return null;
  if (!VERSION.test(e.app_version ?? "") || !VERSION.test(e.build ?? "") || !OS_VERSION.test(e.os_version ?? "")) return null;
  if (p.arch !== undefined) { if (!ARCHES.has(p.arch)) return null; e.arch = p.arch; }
  return e;
}

// Requests group reports that share an envelope.
export const envelopeKey = (e) => JSON.stringify([e.platform, e.channel, e.app_version, e.build, e.os_version, e.arch ?? ""]);

// The report itself, normalised; null when it cannot be sent (bad id, time, kind or type, or no frame left).
export function report(r, now = Date.now()) {
  if (!r || typeof r !== "object") return null;
  if (typeof r.id !== "string" || !UUID.test(r.id)) return null;
  const at = Date.parse(r.occurred_at);
  if (!Number.isFinite(at) || at < now - 30 * DAY || at > now + DAY) return null;
  const type = typeof r.type === "string" ? r.type.replace(TYPE_OTHER, "_") : "";
  if (!KINDS.has(r.kind) || !TYPE.test(type)) return null;
  const frames = (Array.isArray(r.frames) ? r.frames : []).map(frame).filter(Boolean).slice(0, MAX_FRAMES);
  if (!frames.length) return null;
  return { id: r.id.toLowerCase(), occurred_at: new Date(at).toISOString(), kind: r.kind, type, frames };
}

// One frame, normalised by the contract's client rules; null when it fails them.
export function frame(f) {
  if (!f || typeof f !== "object" || typeof f.own !== "boolean") return null;
  const out = { own: f.own };
  if (typeof f.module === "string" && f.module) {
    const base = f.module.split(/[\\/]/).pop();
    if (MODULE.test(base)) out.module = base;
  }
  if (typeof f.image_id === "string") {
    const id = f.image_id.replace(/[{}]/g, "");
    if (IMAGE_ID.test(id)) out.image_id = id;
  }
  if (Number.isSafeInteger(f.offset) && f.offset >= 0) out.offset = f.offset;
  if (typeof f.symbol === "string" && SYMBOL.test(f.symbol)) out.symbol = f.symbol;
  if (typeof f.file === "string") {
    const base = f.file.split(/[\\/]/).pop();
    if (FILE.test(base)) out.file = base;
  }
  if (out.file && Number.isInteger(f.line) && f.line >= 0 && f.line <= 0xffffffff) out.line = f.line;
  if (!out.symbol && !(out.module && out.offset !== undefined)) return null;
  return out;
}
