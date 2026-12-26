// Own-input record for the presence gate (src/presence.js). A live test that drives apps with
// synthetic keyboard or pointer events (cliclick, System Events `key code`) resets the Mac's HID
// idle time just as a person does, so the gate of the next test, in this process or another one,
// used to take the test's own last keystroke for a person and wait the full gate.
//
// Before each such send, selfInput() reads the idle time once and works out when the last earlier
// input happened; after the send it appends one line to the record:
//   {"v":1,"pid":..,"kind":"cliclick","a":<ms>,"b":<ms>,"last":<ms|null>,"off":<ms>}
// a..b is the span in which the test sent its events and last is the earlier input, both on the
// system-wide monotonic clock (process.hrtime: the same clock in every process, unaffected by a
// change of the wall clock); off is Date.now() minus that clock when the line was written.
//
// humanIdle() resolves the latest input against the record: input inside one of those spans is
// replaced by that span's earlier input, repeatedly, so a chain of sends across processes and
// consecutive tests leads back to the last input nobody recorded, which counts as a person's.
// Input outside every span always counts as a person's. It falls back to the plain idle time (the
// rule before this record existed) when the record is missing, unreadable, from another boot or
// clock (off drifted), when a span is too long to trust, or when a send's earlier input could not be
// read. A person who touches the Mac inside a span, while the test is sending, cannot be told from
// the test: that span (at most MAX_SPAN_MS plus SLACK_MS) is the gate's blind window.
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { platform } from "./platform/index.js";

export const SELF_INPUT_ENV = "OPENSKYDIVE_SELF_INPUT_FILE";
export const SLACK_MS = 250; // reading the idle time takes up to this long, so its instant is this uncertain
export const MAX_SPAN_MS = 15000; // a longer send is not trusted: a person may have worked inside it
export const MAX_AGE_MS = 6 * 3600 * 1000; // older lines are ignored
export const MAX_DRIFT_MS = 1000; // wall-minus-monotonic drift beyond this: clock set, sleep or reboot
const ROTATE_BYTES = 512 * 1024;

export const recordFile = (env = process.env) => env[SELF_INPUT_ENV] || join(platform.stateDir(), "self-input.jsonl");
export const monoMs = () => Number(process.hrtime.bigint() / 1000n) / 1000;
const offset = (mono, wall) => wall() - mono();

// Lines of the record and of its rotated predecessor; unreadable files and lines are skipped.
export function readRecord(file = recordFile()) {
  const out = [];
  for (const f of [`${file}.1`, file]) {
    let text = "";
    try { text = readFileSync(f, "utf8"); } catch { continue; }
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try { const e = JSON.parse(line); if (e && e.v === 1) out.push(e); } catch {}
    }
  }
  return out;
}

// One whole line per append (well under the size the OS writes atomically with O_APPEND), so two
// tests writing at once never interleave; the file is rotated, by rename, once it grows large.
export function appendRecord(entry, file = recordFile()) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    try { if (statSync(file).size > ROTATE_BYTES) renameSync(file, `${file}.1`); } catch {}
    appendFileSync(file, `\n${JSON.stringify(entry)}\n`); // the leading newline ends a line a crashed writer left half done
  } catch {}
}

// Earlier input as seen just before a send: the instant of the idle reading minus the idle time.
function lastInputNow(idle, mono) {
  const t0 = mono();
  const s = idle();
  const t1 = mono();
  return typeof s === "number" && Number.isFinite(s) && s >= 0 ? { last: (t0 + t1) / 2 - s * 1000, readAt: t1 } : { last: null, readAt: t1 };
}

// Runs send() (which posts synthetic input) and records the span it took. Records even when send
// throws: some events may already have gone out.
export async function selfInput(kind, send, { idle, file = recordFile(), mono = monoMs, wall = Date.now, pid = process.pid } = {}) {
  const read = idle ?? (await import("./presence.js")).idleSeconds;
  const { last, readAt } = lastInputNow(read, mono);
  try { return await send(); } finally {
    const b = mono();
    appendRecord({ v: 1, pid, kind, a: readAt, b, last, off: offset(mono, wall) }, file);
  }
}

// Usable spans: well formed, recent, short and written on the current clock.
export function usableSpans(entries, { mono = monoMs, wall = Date.now } = {}) {
  const now = mono(), off = offset(mono, wall);
  return entries.filter((e) => [e.a, e.b, e.off].every(Number.isFinite) && e.a <= e.b && e.b <= now + SLACK_MS
    && e.b - e.a <= MAX_SPAN_MS && now - e.b <= MAX_AGE_MS && Math.abs(e.off - off) <= MAX_DRIFT_MS
    && (e.last === null || (Number.isFinite(e.last) && e.last < e.a)));
}

// Follows input instants back through the record. Returns {at, hops, why}: at is the instant of the
// last input that counts as a person's, or null when the chain ends in a send whose earlier input is
// unknown (then the caller keeps the plain idle time).
export function resolveLastInput(at, spans) {
  let hops = 0;
  for (let guard = 0; guard < 1000; guard++) {
    const span = spans.find((e) => e.a - SLACK_MS <= at && at <= e.b + SLACK_MS);
    if (!span) return { at, hops, why: hops ? "input before own sends" : "input outside own sends" };
    if (span.last === null) return { at: null, hops, why: "own send without a reading before it" };
    if (span.last >= at) return { at: null, hops, why: "record out of order" };
    at = span.last;
    hops++;
  }
  return { at: null, hops, why: "record chain too long" };
}

// Seconds since a person last used the Mac, as {s, raw, why}: s is what the gate compares, raw is
// the plain HID idle time. s is never above what the record proves and falls back to raw.
export function humanIdle({ idle, file = recordFile(), mono = monoMs, wall = Date.now, read = readRecord } = {}) {
  const t0 = mono();
  const raw = idle();
  const now = (t0 + mono()) / 2;
  if (typeof raw !== "number" || !Number.isFinite(raw)) return { s: raw ?? null, raw: raw ?? null, why: "idle time unreadable" };
  let entries;
  try { entries = read(file); } catch { entries = []; }
  const spans = usableSpans(entries, { mono, wall });
  if (!spans.length) return { s: raw, raw, why: entries.length ? "no usable own-input record" : "no own-input record" };
  const r = resolveLastInput(now - raw * 1000, spans);
  if (r.at === null) return { s: raw, raw, why: r.why };
  return { s: Math.max(raw, (now - r.at) / 1000), raw, why: r.why, hops: r.hops };
}
