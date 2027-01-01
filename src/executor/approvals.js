// The Computer Use app approvals file the runtime reads before it controls an app, and the answer
// to the runtime's approval request when a task names an app that is not approved yet, so the
// user is never sent to a terminal. High-risk apps (password managers, terminals, iPhone Mirroring,
// consent and remote-control UI) are never added; browsers are not high-risk since founder 2026-12-22 (issue #65:
// on by default, each can be turned off in Settings › Browsers, enforced by guard.js on every backend): they stay behind the runtime's own owner approval. On Windows
// the list lives in the state dir and keys apps by lower-case image name or AppUserModelID.
// A write keeps other keys, replaces the file with an atomic rename, and re-reads it before the
// rename because the runtime writes the same file without a shared lock.
import { readFileSync, writeFileSync, renameSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { platform } from "../platform/index.js";

const KEY = "approvedBundleIdentifiers";
export const APPROVALS_PATH = platform.approvalsPath();

export const HIGH_RISK = new Set([
  "com.apple.Passwords", "com.apple.keychainaccess", "com.1password.1password",
  "com.bitwarden.desktop", "com.kaspersky.kpm", "com.outercorner.Secrets", "pw.buttercup.desktop", "app.padloc", "com.zoho.vault.mac",
  "com.symantec.NortonPasswordManager.combined", "org.pwsafe.pwsafe", "com.app77.pwsafemac", "com.passbolt.safari", "com.apple.Terminal", "com.googlecode.iterm2", "com.apple.ScreenContinuity",
  "com.openai.codex", "com.apple.UserNotificationCenter",
  "fun.brezza.openskydive.app", "fun.brezza.openskydive.native",
  // Windows: Internet Explorer, password managers, terminals, consent and logon UI, remote desktop, Codex, OpenSkydive self.
  "iexplore.exe", "1password.exe", "bitwarden.exe", "keepass.exe", "keepassxc.exe", "dashlane.exe",
  "icloudpasswords.exe", "AppleInc.iCloud_nzyj5cx40ttqa!iCloudPasswords", "stpass.exe", "kpm.exe", "buttercup.exe", "padloc.exe", "pwsafe.exe",
  "passbolt.exe", "Passbolt.Passbolt_knr9d7csm7gng!App", "ZohoCorp.ZohoVaultWindows_hfrrf6a1akhx2!ZohoVaultDesktopApp", "cmd.exe",
  "powershell.exe", "pwsh.exe", "windowsterminal.exe", "wt.exe", "conhost.exe", "openconsole.exe", "mintty.exe",
  "wsl.exe", "bash.exe", "consent.exe", "logonui.exe", "credentialuibroker.exe", "lockapp.exe", "mstsc.exe",
  "msrdc.exe", "anydesk.exe", "teamviewer.exe", "Microsoft.WindowsTerminal_8wekyb3d8bbwe!App",
  "codex.exe", "OpenAI.Codex_2p2nqsd0c76g0!App", "openskydive.exe", "openskydive-native.exe",
].map((id) => id.toLowerCase()));

// The runtime's approval request for an app it may not control yet (an MCP form elicitation).
// Answer it for the app the request is acting on: accept, remembered "always" when offered, unless
// the app is high-risk or the request names another app; decline everything else.
// Returns { answer, app, approved }.
export function answerApproval(params, inFlightApp) {
  const meta = params?._meta ?? {};
  const app = meta.tool_params?.app;
  const decline = { answer: { action: "decline" }, app: typeof app === "string" ? app : null, approved: false };
  if (params?.mode !== undefined && params.mode !== "form") return decline;
  if (meta.connector_id !== "computer-use" || typeof app !== "string" || !app) return decline;
  if (HIGH_RISK.has(app.toLowerCase()) || meta.riskLevel === "high") return decline;
  const wanted = typeof inFlightApp === "string" ? inFlightApp : "";
  // A bundle id in the request must match; a name or path was resolved by the runtime itself.
  if (!wanted || (/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(wanted) && wanted.toLowerCase() !== app.toLowerCase())) return decline;
  const offered = Array.isArray(meta.persist) ? meta.persist : [];
  const persist = ["always", "session"].find((p) => offered.includes(p));
  return { answer: { action: "accept", content: {}, ...(persist && { _meta: { persist } }) }, app, approved: true, persist: persist ?? "once" };
}

function read(path) {
  let raw;
  try { raw = readFileSync(path, "utf8"); } catch (e) { if (e.code === "ENOENT") return { raw: null, doc: {}, ids: [] }; throw e; }
  const doc = JSON.parse(raw);
  const ids = doc[KEY] ?? [];
  if (!doc || typeof doc !== "object" || !Array.isArray(ids) || !ids.every((i) => typeof i === "string")) {
    throw new Error(`${path} is not a valid approvals file; leaving it untouched`);
  }
  return { raw, doc, ids };
}

export function listApproved(path = APPROVALS_PATH) { return read(path).ids; }

// Replace the id list with change(ids) unless done(ids) already holds; returns once done holds on disk.
function update(path, change, done, what) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { raw, doc, ids } = read(path);
    if (done(ids)) return;
    doc[KEY] = change(ids);
    mkdirSync(dirname(path), { recursive: true });
    const tmp = join(dirname(path), `.approvals.${process.pid}.${Date.now()}.${attempt}`);
    writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`, { mode: 0o600, flag: "wx" });
    if (read(path).raw !== raw) { rmSync(tmp, { force: true }); continue; }
    renameSync(tmp, path);
    if (done(read(path).ids)) return;
  }
  throw new Error(`${path} kept changing; ${what}`);
}

// Add bundleId to the approvals file. Returns true when it is approved afterwards.
export function approve(bundleId, path = APPROVALS_PATH) {
  if (HIGH_RISK.has(bundleId.toLowerCase())) return false;
  update(path, (ids) => [...ids, bundleId], (ids) => ids.includes(bundleId), `${bundleId} was not approved`);
  return true;
}

// Remove bundleId from the approvals file. Returns true when it was there.
export function revoke(bundleId, path = APPROVALS_PATH) {
  if (!read(path).ids.includes(bundleId)) return false;
  update(path, (ids) => ids.filter((i) => i !== bundleId), (ids) => !ids.includes(bundleId), `${bundleId} was not removed`);
  return true;
}
