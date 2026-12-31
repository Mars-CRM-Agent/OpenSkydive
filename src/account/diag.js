// Diagnostics from the tray (Windows) and menu-bar (macOS) menus, usable while Settings cannot open and while
// nobody is signed in (docs/account.md "Diagnostics from the menu").
//   - The diagnostic ID a user quotes to support: the User ID when signed in, else this install's own ID,
//     made once (OSD-XXXX-XXXX) and kept next to account.json.
//   - The scrubbing every uploaded file goes through, the same on both platforms: keys and tokens (redact),
//     then the user's home folder, account name, computer name and any email address.
//   - The crash records a log upload adds: the Windows app's crash.log tail, the newest macOS crash report.
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { randomBytes } from "node:crypto";
import { homedir, hostname, userInfo, platform as osName } from "node:os";

// Letters and digits a person can read back on the phone: no 0/O, 1/I/L, U.
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
export const INSTALL_ID = /^OSD-[2-9A-HJKMNP-TV-Z]{4}-[2-9A-HJKMNP-TV-Z]{4}$/;
const CRASH_TAIL = 64 * 1024;
const CRASH_DAYS = 14;

export function newInstallId(bytes = randomBytes(8)) {
  const c = [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join("");
  return `OSD-${c.slice(0, 4)}-${c.slice(4, 8)}`;
}

// This install's ID from <dir>/install-id, written on first use. Never throws: an unwritable folder still gets an
// ID for this call (it changes next time, which only costs support a second lookup).
export function installId(dir) {
  const file = join(dir, "install-id");
  try {
    const v = readFileSync(file, "utf8").trim();
    if (INSTALL_ID.test(v)) return v;
  } catch { /* first use */ }
  const id = newInstallId();
  try { mkdirSync(dir, { recursive: true }); writeFileSync(file, `${id}\n`); } catch { /* read-only state folder */ }
  return id;
}

// {id, kind: "user"|"install", install_id}: what "Copy Diagnostic ID" copies.
export function diagnosticId({ store, dir }) {
  const s = store.load();
  const install = installId(dir);
  const user = s.token ? s.account?.user_id : null;
  return user ? { id: String(user), kind: "user", install_id: install } : { id: install, kind: "install", install_id: install };
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const byLength = (a, b) => b.length - a.length;

// What names this person or computer: {homes, users, hosts}, each longest first.
export function privateWords({ home = homedir(), user = safeUser(), host = hostname() } = {}) {
  const homes = [...new Set([home, home?.replaceAll("\\", "/"), home?.replaceAll("/", "\\")])].filter((h) => h && h.length > 3).sort(byLength);
  const users = user && user.length >= 3 ? [user] : [];
  const short = String(host ?? "").replace(/\.local$/i, "");
  const hosts = [...new Set([host, short])].filter((h) => h && h.length >= 3 && h.toLowerCase() !== "localhost").sort(byLength);
  return { homes, users, hosts };
}

function safeUser() { try { return userInfo().username; } catch { return ""; } }

const word = (w) => new RegExp(`(?<![A-Za-z0-9])${escape(w)}(?![A-Za-z0-9])`, "gi");

// Keys and tokens first (redact), then: the home folder -> ~, any other /Users/<name>, /home/<name> or
// C:\Users\<name> -> the same with <user>, email addresses -> <email>, the computer and account names -> <host> / <user>.
export function scrub(text, redact, { homes = [], users = [], hosts = [] } = privateWords()) {
  let t = redact(String(text));
  for (const h of homes) t = t.replace(new RegExp(escape(h), "gi"), "~");
  t = t.replace(/(\/Users\/|\/home\/)[^/\s"'<>:]+/g, "$1<user>");
  t = t.replace(/([A-Za-z]:(?:\\+|\/)Users(?:\\+|\/))[^\\/"'<>:|?*\r\n]+/gi, "$1<user>"); // a Windows name may hold spaces
  t = t.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, "<email>");
  for (const h of hosts) t = t.replace(word(h), "<host>");
  for (const u of users) t = t.replace(word(u), "<user>");
  return t;
}

export function tail(file, bytes) {
  const size = statSync(file).size;
  return readFileSync(file).subarray(Math.max(0, size - bytes)).toString("utf8");
}

// The crash records worth sending: [{name, text}] before scrubbing.
//   Windows: <logDir>/crash.log (the app writes it, app-win Shell/CrashLog.cs), last 64 KB.
//   macOS: the newest OpenSkydive crash report of the last 14 days in ~/Library/Logs/DiagnosticReports, first 64 KB
//   (the header, the exception and the crashed thread come first in an .ips file).
export function crashFiles(logDir, { os = osName(), home = homedir(), now = Date.now() } = {}) {
  const out = [];
  const crashLog = join(logDir, "crash.log");
  if (existsSync(crashLog)) out.push({ name: "crash.log", text: tail(crashLog, CRASH_TAIL) });
  if (os !== "darwin") return out;
  const dir = join(home, "Library", "Logs", "DiagnosticReports");
  let newest = null;
  try {
    for (const name of readdirSync(dir)) {
      if (!/^OpenSkydive.*\.(ips|crash)$/i.test(name)) continue;
      const t = statSync(join(dir, name)).mtimeMs;
      if (now - t <= CRASH_DAYS * 86400_000 && (!newest || t > newest.t)) newest = { name, t };
    }
  } catch { return out; }
  if (newest) out.push({ name: `crash-report-${newest.name.replace(/[^A-Za-z0-9._-]/g, "_")}`.slice(0, 120), text: readFileSync(join(dir, newest.name)).subarray(0, CRASH_TAIL).toString("utf8") });
  return out;
}

// The state folder the account file lives in: install-id and install.json sit beside it.
export const stateDirOf = (accountFile) => dirname(accountFile);
