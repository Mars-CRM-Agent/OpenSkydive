// High-risk apps (approvals.js HIGH_RISK: browsers, password managers, terminals, consent and remote
// control UI) are not controlled: no click, key, text, scroll, drag or drawing reaches them on
// any executor backend. Reading them (observe) stays allowed, and so do starting (open_app) and quitting
// them as their Quit menu does (quit_app, `quit` op): neither sends input into the app. The check runs at both entries: a plan
// on such an app is refused before its first step (engine.js, highRiskRefusal), and every input
// method of an executor (native.js, openskydive.js) throws before it sends anything (assertNotHighRisk).
// An app may be named by bundle id, image name, AUMID, .app or .exe path, or display name; on macOS a
// name nothing here knows is resolved to its bundle id once (app-id.js) and the verdict cached.
// One exception (issue #65): a browser that is on (browsers.js; on unless the user turned it off in Settings › Browsers). The cache keeps only
// which app a name is; whether its browser is on is read on every call, so turning it off applies at once.
import { HIGH_RISK } from "./approvals.js";
import { resolveBundleId } from "./app-id.js";
import { platform } from "../platform/index.js";
import { isQuitStep } from "../quit.js";
import { browserAllowed, browserOf } from "./browsers.js";
import { hasGrant } from "./highrisk-grants.js";
import { consentScope } from "../consent/gate.js";

// [kind, display name, other ids and names (lower case)]. Kinds: browser, password, terminal, sensitive.
const TABLE = [
  ["browser", "Safari", "com.apple.safari"],
  ["browser", "Google Chrome", "com.google.chrome", "chrome", "chrome.exe"],
  ["browser", "Firefox", "org.mozilla.firefox", "firefox.exe", "mozilla firefox"],
  ["browser", "Microsoft Edge", "com.microsoft.edgemac", "msedge.exe", "msedge", "edge", "microsoft.microsoftedge.stable_8wekyb3d8bbwe!app"],
  ["browser", "Brave", "com.brave.browser", "brave.exe", "brave browser"],
  ["browser", "Arc", "company.thebrowser.browser", "arc.exe"],
  ["browser", "Opera", "com.operasoftware.opera", "opera.exe"],
  ["browser", "Vivaldi", "com.vivaldi.vivaldi", "vivaldi.exe"],
  ["browser", "Chromium", "org.chromium.chromium", "chromium.exe"],
  ["browser", "Zen", "app.zen-browser.zen", "zen.exe", "zen browser"],
  ["browser", "Internet Explorer", "iexplore.exe"],
  ["password", "Passwords", "com.apple.passwords", "密码", "密碼"],
  ["password", "Keychain Access", "com.apple.keychainaccess", "钥匙串访问", "鑰匙圈存取"],
  ["password", "1Password", "com.1password.1password", "1password.exe", "1password 7", "com.agilebits.onepassword7"],
  ["password", "Bitwarden", "com.bitwarden.desktop", "bitwarden.exe"],
  ["password", "KeePass", "keepass.exe"], ["password", "KeePassXC", "keepassxc.exe"], ["password", "Dashlane", "dashlane.exe", "com.dashlane.dashlanephonefinal"],
  ["terminal", "Terminal", "com.apple.terminal", "终端", "終端機"],
  ["terminal", "iTerm", "com.googlecode.iterm2", "iterm2"],
  ["terminal", "Windows Terminal", "windowsterminal.exe", "wt.exe", "microsoft.windowsterminal_8wekyb3d8bbwe!app"],
  ["terminal", "Command Prompt", "cmd.exe", "cmd", "命令提示符"],
  ["terminal", "PowerShell", "powershell.exe", "pwsh.exe", "pwsh", "windows powershell"],
  // Other terminals and SSH clients (founder 2026-12-23: voice-direct opened PowerShell and Termius).
  ["terminal", "Termius", "com.termius-dmg.mac", "termius.exe", "termius"],
  ["terminal", "PuTTY", "putty.exe", "putty"], ["terminal", "MobaXterm", "mobaxterm.exe", "mobaxterm"],
  ["terminal", "Xshell", "xshell.exe", "xshell"], ["terminal", "SecureCRT", "securecrt.exe", "com.vandyke.securecrt"],
  ["terminal", "Tabby", "tabby.exe", "org.tabby"], ["terminal", "WindTerm", "windterm.exe"], ["terminal", "FinalShell", "finalshell.exe"],
  ["terminal", "WezTerm", "wezterm-gui.exe", "wezterm.exe", "com.github.wez.wezterm"], ["terminal", "Warp", "dev.warp.warp-stable", "warp.exe"],
  ["terminal", "Ghostty", "com.mitchellh.ghostty"], ["terminal", "Alacritty", "org.alacritty", "alacritty.exe"],
  ["terminal", "kitty", "net.kovidgoyal.kitty"], ["terminal", "Hyper", "co.zeit.hyper", "hyper.exe"],
  ["terminal", "Royal TS", "royalts.exe", "com.lemonmojo.royaltsx.app", "royal tsx"],
  ["terminal", "Git Bash", "git-bash.exe"], ["terminal", "WSL", "wsl.exe", "wsl", "ubuntu.exe"],
  ["password", "LastPass", "lastpass.exe", "com.lastpass.lastpass", "com.lastpass.lastpassmacdesktop"], ["password", "Enpass", "enpass.exe", "in.sinew.enpass-desktop"],
  ["password", "NordPass", "nordpass.exe", "com.nordsec.nordpass"], ["password", "Proton Pass", "protonpass.exe"], 
  ["password", "Keeper", "keeperpasswordmanager.exe", "keeper password manager", "com.callpod.keepermac.lite", "com.keepersecurity.passwordmanager"],
  ["password", "RoboForm", "roboform.exe", "com.sibersystems.roboform"], ["password", "Strongbox", "com.markmcguill.strongbox.mac", "com.markmcguill.strongbox"],
  ["password", "MacPass", "com.hicknhacksoftware.macpass"], ["password", "KeePassXC (macOS)", "org.keepassxc.keepassxc"],
  // Ids as the installed packages and store listings have them (2027-01-01). A name that is also an everyday word goes by id only.
  ["password", "iCloud Passwords", "icloudpasswords.exe", "appleinc.icloud_nzyj5cx40ttqa!icloudpasswords", "icloud 密码", "icloud 密碼"],
  ["password", "Sticky Password", "stpass.exe"], ["password", "Kaspersky Password Manager", "kpm.exe", "com.kaspersky.kpm"],
  ["password", "Secrets (Outer Corner)", "com.outercorner.secrets", "secrets - password manager"],
  ["password", "Buttercup", "buttercup.exe", "pw.buttercup.desktop"], ["password", "Padloc", "padloc.exe", "app.padloc"],
  ["password", "Zoho Vault", "zohocorp.zohovaultwindows_hfrrf6a1akhx2!zohovaultdesktopapp", "com.zoho.vault.mac", "zoho vault - password manager", "zoho vault for safari"],
  ["password", "Norton Password Manager", "com.symantec.nortonpasswordmanager.combined", "norton password manager app"],
  ["password", "Password Safe", "pwsafe.exe", "org.pwsafe.pwsafe", "com.app77.pwsafemac", "pwsafe - password safe"],
  ["password", "Passbolt", "passbolt.exe", "passbolt.passbolt_knr9d7csm7gng!app", "com.passbolt.safari", "passbolt - password manager"],
  ["sensitive", "iPhone Mirroring", "com.apple.screencontinuity", "iphone 镜像", "iphone 鏡像輸出"],
  ["sensitive", "Codex", "com.openai.codex", "codex.exe", "openai.codex_2p2nqsd0c76g0!app"],
  ["self", "OpenSkydive", "fun.brezza.openskydive.app", "fun.brezza.openskydive.native", "openskydive.exe", "openskydive-native.exe"],
];

// Consentable high-risk apps: user may click Allow Once or Allow Always in OpenSkydive's UI.
// Password managers, terminals, iPhone Mirroring, OS auth/consent UI, remote desktop and OpenSkydive self stay hard-blocked.
const CONSENTABLE = new Map([
  ["codex", { darwin: "com.openai.codex", win32: "openai.codex_2p2nqsd0c76g0!app" }],
]);

export function isConsentable(hit) {
  return !!hit && hit.kind === "sensitive" && CONSENTABLE.has(String(hit.name ?? "").toLowerCase());
}

export function canonicalHighRiskId(hit, os = platform.name) {
  const ids = CONSENTABLE.get(String(hit?.name ?? "").toLowerCase());
  if (ids) return os === "win32" ? ids.win32 : ids.darwin;
  const raw = String(hit?.id ?? "").trim().toLowerCase();
  return raw;
}

export function highRiskGranted(hit, { hasGrantFn = hasGrant, os = platform.name } = {}) {
  if (!isConsentable(hit)) return false;
  const cid = canonicalHighRiskId(hit, os);
  return !!consentScope().once?.has(cid) || !!hasGrantFn(cid);
}

const ROWS = new Map(); // lower-case id or name -> {kind, name}
for (const [kind, name, ...keys] of TABLE) for (const k of [name.toLowerCase(), ...keys]) ROWS.set(k, { kind, name });

const TTL_MS = 60000;
const verdicts = new Map(); // lower-case app -> {hit, at}

const base = (s) => (s.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "").replace(/\.app$/i, "");

// The high-risk app `app` names without asking the system: {id, kind, name}, or null when nothing here knows it.
export function knownHighRisk(app) {
  const raw = String(app ?? "").trim().toLowerCase();
  if (!raw) return null;
  // Windows MSIX Codex runs app\ChatGPT.exe under WindowsApps\OpenAI.Codex_*: identify by package folder, not ChatGPT.exe alone.
  if (/[\\/]windowsapps[\\/]openai\.codex_[^\\/]+[\\/]/i.test(raw)) {
    return { id: "openai.codex_2p2nqsd0c76g0!app", kind: "sensitive", name: "Codex" };
  }
  const stem = base(raw);
  const exe = stem.endsWith(".exe") ? stem : `${stem}.exe`;
  for (const k of [raw, stem, exe]) {
    const row = ROWS.get(k);
    if (HIGH_RISK.has(k) || row) return { id: k, kind: row?.kind ?? "sensitive", name: row?.name ?? String(app).trim() };
  }
  return null;
}

// Terminals (SSH clients included) and password managers are not opened or brought up either (founder 2026-12-23): the
// built-in agent's open_app and activate_app are refused (tools.js toPlan), except for one the user typed to open (agent/kept-apps.js).
export function neverOpened(app) {
  const hit = knownHighRisk(app);
  return hit && (hit.kind === "terminal" || hit.kind === "password") ? hit : null;
}

export const neverOpenedText = (hit) => `refused: ${hit.name} is a ${hit.kind === "password" ? "password manager" : "terminal"}, and OpenSkydive never opens or controls terminals or password managers. Tell the user so in one sentence, in their language; do not try another way.`;

// The high-risk app `app` names that OpenSkydive may not drive, or null: a browser that is on, or a
// consentable high-risk app already granted for this task or permanently, is null.
export async function highRiskApp(app, { allowed = browserAllowed, granted = highRiskGranted, ...opts } = {}) {
  const hit = await highRiskIdentity(app, opts);
  return hit && !allowed(hit) && !granted(hit) ? hit : null;
}

/** Prompt the user when `hit` is consentable; returns { allowed, decision, reason }. */
export async function authorizeHighRisk(hit, { gate, said, os = platform.name, hasGrantFn = hasGrant } = {}) {
  if (!isConsentable(hit)) return { allowed: false, decision: "deny", reason: "never_allowed" };
  if (highRiskGranted(hit, { hasGrantFn, os })) return { allowed: true, decision: "once", reason: "granted" };
  if (!gate) return { allowed: false, decision: "deny", reason: "unavailable" };
  return gate.askHighRisk(hit, { said, canonicalId: canonicalHighRiskId(hit, os) });
}

/** Resolve a high-risk refusal through `gate` when consentable; returns null if allowed, else updated refusal. */
export async function resolveHighRisk(refused, gate) {
  if (!refused?.highRisk || !isConsentable(refused.highRisk) || !gate) return refused;
  const auth = await authorizeHighRisk(refused.highRisk, { gate, said: consentScope().said });
  if (auth.allowed) return null;
  const err = new HighRiskError(refused.highRisk, auth.reason);
  return { ...refused, error: err.message, highRisk: err.highRisk };
}

// The browser row (browsers.js) when `app` is a browser that is on, else null.
export async function allowedBrowser(app, { allowed = browserAllowed, ...opts } = {}) {
  const hit = await highRiskIdentity(app, opts);
  return hit && allowed(hit) ? browserOf(hit) : null;
}

// The high-risk app `app` names, switch or not.
async function highRiskIdentity(app, { resolve = platform.name === "darwin" ? resolveBundleId : null, now = Date.now, cache = true } = {}) {
  const known = knownHighRisk(app);
  if (known || !resolve) return known;
  const key = String(app ?? "").trim().toLowerCase();
  if (!key) return null;
  const hit = cache ? verdicts.get(key) : null;
  if (hit && now() - hit.at < TTL_MS) return hit.hit;
  let id = null;
  try { id = await resolve(String(app).trim()); } catch { /* unknown: the helper decides what it names */ }
  const found = id ? knownHighRisk(id) : null;
  const res = found ? { ...found, name: ROWS.get(found.id)?.name ?? String(app).trim() } : null;
  if (cache) verdicts.set(key, { hit: res, at: now() });
  return res;
}

export function clearHighRiskCache() { verdicts.clear(); }

const KIND_EN = { browser: "a browser", password: "a password manager", terminal: "a terminal", sensitive: "a sensitive system or remote-control app", self: "OpenSkydive itself" };
const KIND_ZH = { browser: "浏览器", password: "密码管理器", terminal: "终端", sensitive: "敏感的系统或远程控制应用", self: "OpenSkydive 自身" };
// A refused browser carries its switch (browsers.js): {id, name}, so the command bar can offer to turn it on.
const withBrowser = (hit) => { const b = browserOf(hit); return b ? { ...hit, browser: { id: b.id, name: b.name } } : hit; };

function errorMessage(hit, reason) {
  if (hit.kind === "browser") {
    return `high-risk: ${hit.name} is a browser the user turned off in Settings › Browsers, so nothing was sent to it. To search the web or open a site, call open_app with search or url (it needs no input); otherwise tell the user they can turn ${hit.name} back on in Settings › Browsers. Never turn it on yourself or try another way. To read it, use observe.`;
  }
  if (hit.kind === "self") {
    return "high-risk: OpenSkydive never controls its own interface or authorization dialogs, so nothing was sent. Tell the user why and do not try another way.";
  }
  if (reason === "declined") return `high-risk: the user declined permission to control ${hit.name}, so nothing was sent to it. Tell the user and stop.`;
  if (reason === "timeout") return `high-risk: permission to control ${hit.name} timed out without an answer, so nothing was sent to it. Tell the user and stop.`;
  if (reason === "stopped" || reason === "closed") return `high-risk: permission to control ${hit.name} was cancelled (${reason}), so nothing was sent to it. Tell the user and stop.`;
  if (reason === "unavailable") return `high-risk: could not show the authorization prompt for ${hit.name} because OpenSkydive UI is not connected, so nothing was sent to it. Tell the user and stop.`;
  return `high-risk: ${hit.name} is ${KIND_EN[hit.kind]}, a high-risk app. OpenSkydive never controls password managers, terminals or other high-risk apps, so nothing was sent to ${hit.name}. Tell the user why and do not try another way. To read it, use observe.`;
}

// The error every refused input carries. Its message starts with "high-risk" (action-result.js files it as refused).
export class HighRiskError extends Error {
  constructor(hit, reason = null) {
    super(errorMessage(hit, reason));
    this.code = "high_risk";
    this.highRisk = { ...withBrowser(hit), ...(reason && { reason }) };
  }
}

// Throws HighRiskError when `app` is high-risk; resolves otherwise.
export async function assertNotHighRisk(app, opts) {
  const hit = await highRiskApp(app, opts);
  if (hit) throw new HighRiskError(hit);
}

// A plan on a high-risk app that does anything but wait (read) or quit is refused before its first step:
// {i, error, highRisk} in keyboardRefusal's shape (engine.js), or null. The executor's own highRisk
// (which may ask the system) decides; one without it (a test fake) gets the table only.
export async function highRiskRefusal(app, steps = [], x = null) {
  const passes = (s) => s && typeof s === "object" && (isQuitStep(s, x) || Object.keys(s).every((k) => k === "wait" || k === "timeout_ms"));
  const i = steps.findIndex((s) => !passes(s));
  if (i < 0) return null;
  const known = x?.highRisk ? null : knownHighRisk(app);
  const hit = x?.highRisk ? await x.highRisk(app) : known && !browserAllowed(known) && !highRiskGranted(known) ? known : null;
  if (!hit) return null;
  return { i, error: new HighRiskError(hit).message, highRisk: withBrowser(hit) };
}

// What the command bar says when a run stops at a high-risk app, in the user's language (Han: Chinese).
export function highRiskText(hit, said = [], reason = hit?.reason ?? null) {
  const zh = /\p{Script=Han}/u.test(said.join("")) && !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(said.join(""));
  if (hit.kind === "browser") {
    if (zh) return `${hit.name} 的浏览器控制已在“设置 › 浏览器”中关闭，所以没有在里面点击或输入。要让 OpenSkydive 在 ${hit.name} 里操作，可在那里重新开启。`;
    return `Browser control is off for ${hit.name} in Settings › Browsers, so nothing was clicked or typed in it. To let OpenSkydive work in ${hit.name}, turn it back on there.`;
  }
  if (hit.kind === "self") {
    return zh ? "OpenSkydive 不会控制自己的界面或授权弹窗，所以没有执行该操作。" : "OpenSkydive does not control its own interface or authorization prompts, so nothing was done.";
  }
  if (reason === "declined") {
    return zh ? `你没有允许 OpenSkydive 控制 ${hit.name}，所以没有对它做任何操作。` : `You did not allow OpenSkydive to control ${hit.name}, so nothing was done in it.`;
  }
  if (reason === "timeout") {
    return zh ? `等待授权控制 ${hit.name} 已超时，所以没有对它做任何操作。` : `Timed out waiting for permission to control ${hit.name}, so nothing was done in it.`;
  }
  if (reason === "stopped" || reason === "closed") {
    return zh ? `授权请求已取消，没有对 ${hit.name} 做任何操作。` : `Authorization for ${hit.name} was cancelled, so nothing was done in it.`;
  }
  if (reason === "unavailable") {
    return zh ? `无法弹出 ${hit.name} 的授权请求（OpenSkydive 界面未连接），所以没有对它做任何操作。` : `Could not show the authorization prompt for ${hit.name} because the OpenSkydive app is not connected, so nothing was done in it.`;
  }
  if (zh) return `${hit.name} 是${KIND_ZH[hit.kind]}，属于高风险应用，OpenSkydive 不会控制它（密码管理器和终端永远不会被控制），所以没有对它做任何操作。`;
  return `${hit.name} is ${KIND_EN[hit.kind]}, a high-risk app, so OpenSkydive does not control it (password managers and terminals are never controlled). Nothing was done in ${hit.name}.`;
}
