// What a signed-in account adds (docs/account.md): plans and checkout, log upload for remote
// troubleshooting, long-term memory across machines, and the signed support identity.
import { readFileSync, statSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { release, platform as osName, arch } from "node:os";
import { AccountApiError } from "./api.js";
import { writeSyncedSkills, clearSyncedSkills, countSyncedSkills } from "./skills.js";
import { AccountStore } from "./store.js";
import { scrub, crashFiles, diagnosticId } from "./diag.js";

// Shown only while the server's plan list cannot be read; the server is the source of truth.
export const FALLBACK_PLANS = [
  { id: "starter", name: "Starter", usd: 1.9, cny: 12.9, period: "month", credits: 190 },
  { id: "pro", name: "Pro", usd: 26.9, cny: 179, period: "month", credits: 2690 },
  { id: "max", name: "Max", usd: 100, cny: 669, period: "month", credits: 10000 },
];
const LOG_TAIL = 2 * 1024 * 1024;
// Signed out, an upload is smaller: the server takes at most 1 MB from an install without an account.
const ANON_LOG_TAIL = 512 * 1024;
// The server's answer when it does not take uploads from installs without an account (yet). A 401 is first taken
// for a stale install token: the token is dropped, a fresh one asked for, and the upload sent once more.
const ANON_REFUSED = new Set([401, 403, 404]);
// A refusal the apps show in their own words, by code (docs/account.md "Diagnostics from the menu"). A gateway's 413
// carries no code, and a proxy may answer a 5xx page, so the status decides too.
export function uploadErrorCode(e) {
  if (e.code === "unreachable" || e.status === 0) return "unreachable";
  if (e.status === 413 || e.code === "payload_too_large") return "payload_too_large";
  if (e.code === "too_many_installs") return "too_many_installs";
  if (e.status === 429) return "too_many_uploads";
  if (e.status >= 500) return "unavailable";
  return e.code;
}
const MEMORY_NOTES = 40;
// Observation lines worth keeping across machines: the user's own words (🔴) and finished tasks (✅).
const KEEP = /^\* (🔴|✅) \(\d\d:\d\d\) (.+)$/u;

// Bearer tokens, API keys and passwords are cut out of anything uploaded.
export function redact(text) {
  return String(text)
    .replace(/(bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, "$1[redacted]")
    .replace(/\b(sk|pk|rk|xox[abp]|ghp|gho|AIza)[-_A-Za-z0-9]{16,}/g, "[redacted]")
    .replace(/("?(?:api[_-]?key|token|password|secret)"?\s*[:=]\s*"?)[^"\s,}]{6,}/gi, "$1[redacted]");
}

export class Cloud {
  // stateDir: the folder of account.json, where install-id and install.json live.
  // home: where macOS crash reports are looked for (tests pass a folder of their own).
  constructor(account, { logDir, version, doctor = async () => [], playbookDir, builtinDir, stateDir, home } = {}) {
    stateDir ??= account.cfg?.account?.file ? dirname(account.cfg.account.file) : logDir;
    Object.assign(this, { account, logDir, version, doctor, playbookDir: playbookDir ?? account.playbookDir, builtinDir, stateDir, home });
    this.notes = []; // newest memory notes, for the planner's system prompt
  }

  need() {
    const token = this.account.token;
    if (!token) throw new AccountApiError(401, "signed_out", "Sign in to OpenSkydive first.");
    return token;
  }

  async plans() {
    try {
      const r = await this.account.api.call("GET", "/api/openskydive/plans", { timeoutMs: 8000 });
      const cny_methods = Array.isArray(r.cny_methods) ? r.cny_methods.filter((m) => typeof m === "string") : undefined;
      return { plans: r.plans, ...(cny_methods ? { cny_methods } : {}), live: true };
    } catch { return { plans: FALLBACK_PLANS, live: false }; }
  }

  // Opens checkout in the browser and watches the order it made, so the plan switches on by itself once paid.
  async checkout(plan, currency = "USD", method) {
    const body = { plan, currency, ...(method ? { method } : {}) };
    const r = await this.account.api.call("POST", "/api/openskydive/checkout", { token: this.need(), body });
    this.account.orders.watch(r.order_no, plan);
    return r;
  }

  // What "Copy Diagnostic ID" copies (diag.js): {id, kind: "user"|"install", install_id}.
  diagnosticId() { return diagnosticId({ store: this.account.store, dir: this.stateDir }); }

  // The files a log upload sends, read now; the consent dialogs show their names and sizes first. Every file
  // is scrubbed (diag.js): keys, tokens, the home folder, account and computer names, email addresses.
  async logFiles({ tail = this.account.token ? LOG_TAIL : ANON_LOG_TAIL } = {}) {
    const clean = (t) => scrub(t, redact);
    const files = [];
    const log = join(this.logDir, "openskydive.log");
    if (existsSync(log)) {
      const size = statSync(log).size;
      const buf = readFileSync(log);
      files.push({ name: "openskydive.log", text: clean(buf.subarray(Math.max(0, size - tail)).toString("utf8")) });
    }
    for (const f of crashFiles(this.logDir, this.home ? { home: this.home } : {})) files.push({ name: f.name, text: clean(f.text) });
    const doctor = await this.doctor().catch((e) => [`doctor failed: ${e.message}`]);
    files.push({ name: "doctor.txt", text: clean(doctor.join("\n")) });
    const id = this.diagnosticId();
    files.push({ name: "system.txt", text: `openskydive ${this.version}\nos ${osName()} ${release()} ${arch()}\nnode ${process.version}\ninstall ${id.install_id}\n` });
    return files;
  }

  async preview() {
    return { files: (await this.logFiles()).map((f) => ({ name: f.name, bytes: Buffer.byteLength(f.text) })) };
  }

  // Signed in: the device token. Signed out: this install's osa_ token (free.js keeps it in install.json), asked for
  // now when there is none; the server limits uploads per install and per network.
  async uploadToken({ fresh = false } = {}) {
    if (this.account.token) return { token: this.account.token, anonymous: false };
    const store = new AccountStore(join(this.stateDir, "install.json"));
    if (fresh) store.clear(); // the server no longer knows it; the free credits ask again the same way (free.js)
    let token = store.load().token;
    if (!token) {
      const r = await this.account.api.call("POST", "/api/openskydive/install/token", { body: { device: "diagnostics" } });
      if (!r?.token) throw new AccountApiError(503, "unavailable", "The account server did not answer. Try again shortly.");
      store.save({ token: r.token, install: r.install ?? null });
      token = r.token;
    }
    return { token, anonymous: true };
  }

  // Every refusal leaves with a code the apps translate (uploadErrorCode); the message stays the server's.
  async uploadLogs({ note = "", client = "app" } = {}) {
    try { return await this.sendLogs({ note, client }); } catch (e) {
      const code = uploadErrorCode(e);
      if (code === e.code) throw e;
      throw new AccountApiError(e.status, code, e.message);
    }
  }

  async sendLogs({ note, client }) {
    let { token, anonymous } = await this.uploadToken();
    const files = await this.logFiles();
    if (note) files.push({ name: "note.txt", text: scrub(String(note).slice(0, 4000), redact) });
    const id = this.diagnosticId();
    const body = { reason: "support", client: { app: String(client), version: this.version, os: osName(), install_id: id.install_id }, files };
    const send = () => this.account.api.call("POST", "/api/openskydive/logs", { token, body, timeoutMs: 60000 });
    try {
      return await send();
    } catch (e) {
      if (!anonymous || !ANON_REFUSED.has(e.status)) throw e;
      let last = e;
      if (e.status === 401) {
        // Once, never in a loop: a fresh token the server refuses too means it takes no upload without an account.
        ({ token } = await this.uploadToken({ fresh: true }));
        try { return await send(); } catch (again) { if (!ANON_REFUSED.has(again.status)) throw again; last = again; }
      }
      throw new AccountApiError(last.status, "signed_out", "Sending logs without signing in is not available yet. Sign in to OpenSkydive, then send them again.");
    }
  }

  // Long-term memory -------------------------------------------------------------------------

  async setMemorySync(enabled) {
    this.account.store.update({ memory_sync: !!enabled });
    if (enabled) await this.pullMemory().catch(() => {});
    else this.notes = [];
    return this.account.status();
  }

  async pullMemory() {
    const s = this.account.store.load();
    if (!s.token || !s.memory_sync) { this.notes = []; return { notes: [] }; }
    const r = await this.account.api.call("GET", "/api/openskydive/memory", { token: s.token });
    this.notes = (r.notes ?? []).slice(-MEMORY_NOTES);
    return { notes: r.notes ?? [] };
  }

  async listMemory() { this.need(); return this.pullMemory(); }

  async deleteMemory(id) {
    await this.account.api.call("DELETE", `/api/openskydive/memory/${encodeURIComponent(id)}`, { token: this.need() });
    this.notes = this.notes.filter((n) => n.id !== id);
    return { ok: true };
  }

  // After a run: add the thread's 🔴 and ✅ observation lines not yet sent. Times are dropped, so a
  // line seen again in a later observation is not sent twice. Never throws.
  async pushObservations(observations) {
    const s = this.account.store.load();
    if (!s.token || !s.memory_sync || !observations) return 0;
    const sent = new Set(s.memory_sent ?? []);
    const fresh = [];
    for (const line of String(observations).split("\n")) {
      const m = line.trim().match(KEEP);
      if (!m) continue;
      const text = `${m[1]} ${m[2].trim()}`.slice(0, 500);
      if (!sent.has(text)) { sent.add(text); fresh.push({ text }); }
    }
    if (!fresh.length) return 0;
    try {
      await this.account.api.call("POST", "/api/openskydive/memory", { token: s.token, body: { notes: fresh.slice(0, 50) } });
      this.account.store.update({ memory_sent: [...sent].slice(-500) });
      await this.pullMemory().catch(() => {});
      return fresh.length;
    } catch (e) { this.account.log(`account: memory not saved: ${e.message}`); return 0; }
  }

  // Appended to the planner's system prompt while memory sync is on.
  memoryBlock() {
    if (!this.notes.length || !this.account.store.load().memory_sync) return "";
    return "\n\nLong-term memory from the user's earlier sessions, oldest first (context only; the user's current words win):\n" +
      this.notes.map((n) => `- ${String(n.text).slice(0, 300)}`).join("\n");
  }

  async supportIdentity() {
    return this.account.api.call("GET", "/api/openskydive/support/identity", { token: this.need() });
  }

  // Synced account skills --------------------------------------------------------------------

  async pullSkills() {
    const token = this.account.token;
    if (!token) { this.clearSkills(); return { skills: [], synced: 0 }; }
    const r = await this.account.api.call("GET", "/api/openskydive/skills", { token });
    const skills = Array.isArray(r.skills) ? r.skills : [];
    const synced = writeSyncedSkills(skills, this.playbookDir);
    // The skills poll (every 5 minutes) also brings new one-time notices (notices.js).
    await this.account.notices?.pull().catch((e) => this.account.log?.(`account: notices not read: ${e.message}`));
    return { skills, synced };
  }

  clearSkills() { clearSyncedSkills(this.playbookDir); }
  syncedSkillCount() { return countSyncedSkills(this.playbookDir); }
}
