// Early voice actions: an "open <app>" at the head of a voice take starts while the user is still speaking.
// The apps post every partial text of a take (POST /agent/early); when its lead clause names an app this
// computer has ("打开相册，删除重复的照片", "open Notes and ..."), the app is opened at once, in the background as
// open_app does, before the rest of the sentence is heard, checked or planned. The run that follows is told it
// is open (withContext), and the intent check passes a take whose lead is the action already taken, with no
// model call. A take that changes its mind ("打开相册，不对，打开备忘录", or a later partial that no longer opens
// that app) undoes the action: an app this opened is quit again, one that was already running is left alone,
// and the new target is opened instead. A take discarded, or left out by the intent check, undoes it too.
// Safety (founder 2026-12-23, after "打开 temu 后台" opened a terminal from the partial "打开terminal"):
//   - a lead acts only once it has held for STABLE_MS: a partial that a newer one corrects within that time
//     (term -> terminal -> temu) opens nothing;
//   - consoles (Terminal, cmd, PowerShell, Windows Terminal...) are never opened early; a final instruction
//     that asks for one goes through the run as usual;
//   - a later partial that no longer names the app (and no longer contains the words that named it) undoes it;
//   - undo closes only an app this opened whose window the user has not touched since (its accessibility text
//     is unchanged), the way its close button does; it never kills a process. A correction heard while the app
//     was opening or within FRESH_MS after its window came up undoes it without that check: the window is still
//     drawing (Paint on Windows changes its text for a second after launch), and the user is still speaking.
import { openApp } from "./tools.js";
import { darwinApps } from "./early-apps.js";
import { neverOpened } from "../executor/highrisk.js";

const POLITE = String.raw`(?:请你?|帮我|帮忙|麻烦你?|给我|你)*`;
const VERB = new RegExp(String.raw`^${POLITE}\s*(?:打开|开启|启动|打開|開啟|啟動|(?:please\s+)?(?:open|launch|start)(?:\s+up)?)\s*(?:一下)?\s*(?:the\s+)?`, "i");
// Words that take back what came before them in the same take.
const RETRACT = /不对|算了|说错了|搞错了|不要了|不用了|\b(?:no wait|wait no|scratch that|never mind|cancel that)\b/i;
const STOP = /[，,。.;；！!？?、\n]|然后|再|并且|\b(?:and|then)\b/i;
const TAIL = /\s*(?:app|应用|软件|程序|一下|吧|呀|啊)$/i;
const RECENT_MS = 60_000;
const STABLE_MS = 600;
const FRESH_MS = 3000;
// Command lines are never opened from a partial: a misheard word ("term", "terminal") must not start a shell.
const CONSOLE = /^(?:terminal|iterm2?|warp|ghostty|alacritty|kitty|hyper|console|cmd|cmd\.exe|powershell|pwsh|wt|windows ?terminal|windowsterminal|命令提示符|命令行|终端)$/i;

// Chinese and spoken names of common apps per platform; other names must match an installed app exactly.
export const ALIASES = {
  darwin: {
    相册: "Photos", 照片: "Photos", 图片: "Photos", 备忘录: "Notes", 笔记: "Notes", 计算器: "Calculator", 日历: "Calendar",
    提醒事项: "Reminders", 提醒: "Reminders", 邮件: "Mail", 地图: "Maps", 音乐: "Music", 访达: "Finder", 终端: "Terminal",
    系统设置: "System Settings", 设置: "System Settings", 浏览器: "Safari", 谷歌浏览器: "Google Chrome", 微信: "WeChat", 文本编辑: "TextEdit", 预览: "Preview",
    通讯录: "Contacts", 信息: "Messages", 短信: "Messages", 天气: "Weather", 时钟: "Clock", 剪映: "VideoFusion-macOS",
  },
  win32: {
    相册: "Photos", 照片: "Photos", 图片: "Photos", 记事本: "Notepad", 计算器: "Calculator", 画图: "mspaint", 日历: "Calendar",
    邮件: "Mail", 地图: "Maps", 浏览器: "msedge", 谷歌浏览器: "chrome", 文件资源管理器: "explorer", 资源管理器: "explorer", 设置: "ms-settings:",
    微信: "WeChat", 终端: "Terminal", 剪映: "JianyingPro",
  },
};
const ENGLISH = { darwin: ["Photos", "Notes", "Calculator", "Calendar", "Reminders", "Mail", "Maps", "Music", "Finder", "Terminal", "Safari", "WeChat", "TextEdit", "Preview", "Contacts", "Messages"],
  win32: ["Photos", "Notepad", "Calculator", "Paint", "Calendar", "Mail", "Maps", "Edge", "Terminal", "WeChat", "Explorer"] };
const CJK = /^[\u3400-\u9fff]/;

/** The part of a take after its last retraction ("打开相册，不对，打开备忘录" -> "打开备忘录"). */
export function lastIntent(text) {
  const parts = String(text ?? "").split(RETRACT);
  return parts.at(-1).replace(/^[\s，,。.;；！!？?、]+/, "");
}

/** The app named by the take's lead clause, or null. `installed(name)` answers for names outside the table. */
export function leadApp(text, os = process.platform, installed = () => null) {
  const m = VERB.exec(lastIntent(text).trim());
  if (!m) return null;
  const rest = lastIntent(text).trim().slice(m[0].length);
  const aliases = ALIASES[os] ?? {};
  // Chinese names may run straight into the next words in a partial without punctuation ("打开相册删除").
  if (CJK.test(rest)) {
    const hit = Object.keys(aliases).filter((k) => rest.startsWith(k)).sort((a, b) => b.length - a.length)[0];
    return hit && !isConsole(aliases[hit]) ? { app: aliases[hit], said: hit } : null;
  }
  const name = rest.split(STOP)[0].replace(TAIL, "").trim();
  if (!name || name.length > 40 || isConsole(name)) return null;
  const english = (ENGLISH[os] ?? []).find((n) => n.toLowerCase() === name.toLowerCase());
  if (english) return { app: os === "win32" && english === "Edge" ? "msedge" : os === "win32" && english === "Paint" ? "mspaint" : english, said: name };
  const found = installed(name);
  return found && !isConsole(found) ? { app: found, said: name } : null;
}

/** A command line or terminal app: never opened from a partial. */
export function isConsole(app) {
  return CONSOLE.test(String(app ?? "").trim().replace(/\.app$/i, "")) || !!neverOpened(app);
}

// Only after a tool succeeded can an exact app name outside the alias table confirm an open-only request.
export function matchesOpened(text, opened) {
  const intent = lastIntent(text).trim();
  if (!opened?.size || !VERB.test(intent)) return false;
  const name = intent.replace(VERB, "").replace(/[。.!！]+$/, "").trim().toLowerCase();
  const app = opened.get(name) ?? opened.get(name.replace(TAIL, "").trim());
  return !!app && !isConsole(app);
}

/** The take says more than its lead clause opening `said` ("打开微信，给张三发消息"; not "打开微信吧" or "open Calculator"). */
export function beyondLead(text, said = "") {
  let rest = lastIntent(text).trim().replace(VERB, "");
  const i = rest.toLowerCase().indexOf(String(said).toLowerCase());
  if (said && i >= 0) rest = rest.slice(0, i) + rest.slice(i + String(said).length);
  return rest.replace(/[\p{P}\p{S}\s]+/gu, "").replace(/^(?:app|应用|软件|程序|一下|吧|呀|啊)+$/i, "").length > 1;
}

// The take still says the words that named the app ("打开计算器算一下" still holds "计算器"; "打开temu后台" no longer holds "terminal").
function stillSays(text, said) {
  return !!said && lastIntent(text).toLowerCase().includes(String(said).toLowerCase());
}

export class EarlyActions {
  /** `rt`: the runtime (run, engine, log); `os`, `installed`, `launch` and `now` for tests. */
  constructor(rt, { os = process.platform, installed = os === "darwin" ? darwinApps() : () => null, launch = openApp, now = Date.now, stableMs = STABLE_MS, freshMs = FRESH_MS, timers = globalThis } = {}) {
    Object.assign(this, { rt, os, installed, launch, now, stableMs, freshMs, timers });
    this.takes = new Map(); // take id -> { app, said, launched, at, opening, seen }
    this.pending = new Map(); // take id -> a lead waiting to hold for stableMs { app, done, cancel }
  }

  /** A partial or final text of take `take`. Resolves { app } when an action is (or already was) taken, else null. */
  async heard(take, text) {
    const key = String(take ?? "");
    if (!key) return null;
    this.rt.apps?.list().catch(() => null); // the app list is fresh when the take ends (direct.js)
    const lead = leadApp(text, this.os, this.installed);
    const had = this.takes.get(key);
    if (had && had.app === lead?.app) return { app: had.app };
    if (had && !lead && !RETRACT.test(text) && stillSays(text, had.said)) return { app: had.app }; // a partial still forming
    const wait = this.pending.get(key);
    if (wait && wait.app === lead?.app) { wait.text = String(text); return wait.done; }
    wait?.cancel();
    if (had) await this.undo(key, `the take now says "${String(text).slice(0, 60)}"`);
    if (!lead) return null;
    return this.hold(key, lead, String(text));
  }

  // Acts on `lead` once no newer partial of the take has changed it for stableMs; null when one did.
  hold(key, lead, text) {
    const w = { app: lead.app, text, cancelled: false };
    w.done = new Promise((ok) => {
      const timer = this.stableMs > 0 ? this.timers.setTimeout(ok, this.stableMs) : (ok(), null);
      w.cancel = () => { w.cancelled = true; if (timer) this.timers.clearTimeout(timer); ok(); };
    }).then(() => {
      if (this.pending.get(key) === w) this.pending.delete(key);
      return w.cancelled ? null : this.act(key, lead, w.text);
    });
    this.pending.set(key, w);
    return w.done;
  }

  async act(key, lead, text) {
    const action = { app: lead.app, said: lead.said, launched: false, at: this.now(), text };
    this.takes.set(key, action);
    this.keep();
    action.opening = this.open(action);
    await action.opening;
    return action.failed ? null : { app: action.app };
  }

  async open(action) {
    const x = this.rt.engine?.x;
    const t0 = this.now();
    try {
      action.launched = !(await this.running(action.app));
      await this.rt.run(async () => {
        await this.launch(action.app);
        // Windows starts a background app on its first read; the text read is what an untouched window shows (undo).
        action.seen = await x?.ax?.(action.app).catch(() => null);
      }, { reset: false, app: action.app, label: `OpenSkydive early open_app ${action.app}` });
      action.openedAt = this.now();
      // Notepad and Paint change their window text by themselves for a few seconds after launch, and a take left out is
      // judged 5-6 s after its lead opened the app (Windows test PC, 2026-12-29: every one kept as "touched"). Within
      // freshMs the window counts as untouched anyway, so the text read when it is up is what an untouched one shows. Only
      // a text read at open is replaced: with none (a Mac app not up yet) a window counts as untouched, and a later read
      // there could differ by itself (test Mac, 2026-12-29: Calculator and Notes kept after a second read).
      const settle = this.timers.setTimeout(() => {
        if ([...this.takes.values()].includes(action)) x?.ax?.(action.app).then((t) => { if (typeof t === "string" && typeof action.seen === "string") action.seen = t; }, () => {});
      }, this.freshMs);
      settle?.unref?.();
      this.rt.log?.(`voice early: opened ${action.app}${action.launched ? "" : " (already running)"} in ${this.now() - t0} ms from "${action.text.slice(0, 40)}"`);
    } catch (e) {
      action.failed = true;
      this.rt.log?.(`voice early: open ${action.app} failed: ${e.message}`);
    }
  }

  async running(app) {
    const x = this.rt.engine?.x;
    try {
      const r = await x?.client?.call?.("pid", { app: (await x.names?.resolve?.(app)) ?? app }, { timeoutMs: 2000 });
      return (r?.pid ?? 0) > 0;
    } catch { return false; }
  }

  /** Takes back the action of `take`: quits the app if this opened it. */
  async undo(take, why) {
    this.pending.get(String(take ?? ""))?.cancel();
    const a = this.takes.get(String(take ?? ""));
    if (!a) return;
    this.takes.delete(String(take));
    const asked = this.now();
    await a.opening;
    if (a.failed || !a.launched) { this.rt.log?.(`voice early: kept ${a.app} (${why}; it was already running)`); return; }
    const fresh = asked - (a.openedAt ?? asked) <= this.freshMs; // heard while opening (negative) or just after
    if (!fresh && await this.touched(a)) { this.rt.log?.(`voice early: kept ${a.app} (${why}; its window changed since it opened)`); return; }
    try {
      await this.rt.run(() => this.rt.engine.plan({ app: a.app, steps: [{ quit: true }], state: "none" }), { reset: false, app: a.app, label: `OpenSkydive early undo ${a.app}` });
      this.rt.log?.(`voice early: quit ${a.app} again (${why})`);
    } catch (e) { this.rt.log?.(`voice early: undo ${a.app} failed: ${e.message}`); }
  }

  /** The judge left out the take that `action` (from matching) was taken for ("打开计算器，是我小时候最喜欢做的事"
   *  opened Calculator from its partial): the action is taken back as a dropped take's is. */
  async release(action, why) {
    for (const [key, a] of this.takes) if (a === action) return this.undo(key, why);
  }

  /** The recent action whose app the words `text` still open, or null; `claim` marks it used by a run. */
  matching(text, { claim = false } = {}) {
    const lead = leadApp(text, this.os, this.installed);
    if (!lead) return null;
    for (const [key, a] of this.takes) {
      if (a.app !== lead.app || a.failed || this.now() - a.at > RECENT_MS) continue;
      if (claim) this.takes.delete(key);
      return a;
    }
    return null;
  }

  /**
   * The intent check of a take whose lead was already acted on: { early, verdict }. The verdict (no model call) comes
   * when the take is only that lead or no rewrite is asked; a take saying more is still rewritten (misheard names).
   */
  shortcut(text, { rewrite = false } = {}) {
    const early = this.matching(text);
    if (!early || (rewrite && beyondLead(text, early.said))) return { early, verdict: null };
    this.rt.log?.("agent intent instruction by early action 0ms");
    return { early, verdict: { instruction: true, reason: "its first words were already acted on", by: "early" } };
  }

  /** `context` for a run of `text`, with `early` naming the app already opened for it (the action is claimed). */
  into(text, context) {
    const a = this.matching(text, { claim: true });
    return a ? { ...(context && typeof context === "object" ? context : {}), early: a.app } : context;
  }

  // The user may have used the window since it opened: its accessibility text is not what it was then. Unknown
  // (no read either time) counts as untouched only when nothing was read at open either.
  async touched(a) {
    const now = await this.rt.engine?.x?.ax?.(a.app).catch(() => null);
    return typeof a.seen === "string" && typeof now === "string" && now !== a.seen;
  }

  keep() {
    for (const [key, a] of this.takes) if (this.now() - a.at > RECENT_MS) this.takes.delete(key);
  }
}

