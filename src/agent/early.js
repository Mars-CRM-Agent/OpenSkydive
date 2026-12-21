// Early voice actions: an "open <app>" at the head of a voice take starts while the user is still speaking.
// The apps post every partial text of a take (POST /agent/early); when its lead clause names an app this
// computer has ("打开相册，删除重复的照片", "open Notes and ..."), the app is opened at once, in the background as
// open_app does, before the rest of the sentence is heard, checked or planned. The run that follows is told it
// is open (withContext), and the intent check passes a take whose lead is the action already taken, with no
// model call. A take that changes its mind ("打开相册，不对，打开备忘录", or a later partial that no longer opens
// that app) undoes the action: an app this opened is quit again, one that was already running is left alone,
// and the new target is opened instead. A take discarded or left out undoes it too.
import { openApp } from "./tools.js";
import { darwinApps } from "./early-apps.js";

const POLITE = String.raw`(?:请你?|帮我|帮忙|麻烦你?|给我|你)*`;
const VERB = new RegExp(String.raw`^${POLITE}\s*(?:打开|开启|启动|打開|開啟|啟動|(?:please\s+)?(?:open|launch|start)(?:\s+up)?)\s*(?:一下)?\s*(?:the\s+)?`, "i");
// Words that take back what came before them in the same take.
const RETRACT = /不对|算了|说错了|搞错了|不要了|不用了|\b(?:no wait|wait no|scratch that|never mind|cancel that)\b/i;
const STOP = /[，,。.;；！!？?、\n]|然后|再|并且|\b(?:and|then)\b/i;
const TAIL = /\s*(?:app|应用|软件|程序|一下|吧|呀|啊)$/i;
const RECENT_MS = 60_000;

// Chinese and spoken names of common apps per platform; other names must match an installed app exactly.
const ALIASES = {
  darwin: {
    相册: "Photos", 照片: "Photos", 图片: "Photos", 备忘录: "Notes", 笔记: "Notes", 计算器: "Calculator", 日历: "Calendar",
    提醒事项: "Reminders", 提醒: "Reminders", 邮件: "Mail", 地图: "Maps", 音乐: "Music", 访达: "Finder", 终端: "Terminal",
    系统设置: "System Settings", 设置: "System Settings", 浏览器: "Safari", 微信: "WeChat", 文本编辑: "TextEdit", 预览: "Preview",
    通讯录: "Contacts", 信息: "Messages", 短信: "Messages", 天气: "Weather", 时钟: "Clock", 剪映: "VideoFusion-macOS",
  },
  win32: {
    相册: "Photos", 照片: "Photos", 图片: "Photos", 记事本: "Notepad", 计算器: "Calculator", 画图: "mspaint", 日历: "Calendar",
    邮件: "Mail", 地图: "Maps", 浏览器: "msedge", 文件资源管理器: "explorer", 资源管理器: "explorer", 设置: "ms-settings:",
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
    return hit ? { app: aliases[hit], said: hit } : null;
  }
  const name = rest.split(STOP)[0].replace(TAIL, "").trim();
  if (!name || name.length > 40) return null;
  const english = (ENGLISH[os] ?? []).find((n) => n.toLowerCase() === name.toLowerCase());
  if (english) return { app: os === "win32" && english === "Edge" ? "msedge" : os === "win32" && english === "Paint" ? "mspaint" : english, said: name };
  const found = installed(name);
  return found ? { app: found, said: name } : null;
}

export class EarlyActions {
  /** `rt`: the runtime (run, engine, log); `os`, `installed`, `launch` and `now` for tests. */
  constructor(rt, { os = process.platform, installed = os === "darwin" ? darwinApps() : () => null, launch = openApp, now = Date.now } = {}) {
    Object.assign(this, { rt, os, installed, launch, now });
    this.takes = new Map(); // take id -> { app, launched, at, opening }
  }

  /** A partial or final text of take `take`. Resolves { app } when an action is (or already was) taken, else null. */
  async heard(take, text) {
    const key = String(take ?? "");
    if (!key) return null;
    const lead = leadApp(text, this.os, this.installed);
    const had = this.takes.get(key);
    if (had && had.app === lead?.app) return { app: had.app };
    if (had && !lead && !RETRACT.test(text)) return { app: had.app }; // a partial still forming
    if (had) await this.undo(key, `the take now says "${String(text).slice(0, 60)}"`);
    if (!lead) return null;
    const action = { app: lead.app, launched: false, at: this.now(), text: String(text) };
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
        await x?.ax?.(action.app).catch(() => {}); // Windows starts a background app on its first read
      }, { reset: false, app: action.app, label: `OpenSkydive early open_app ${action.app}` });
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
    const a = this.takes.get(String(take ?? ""));
    if (!a) return;
    this.takes.delete(String(take));
    await a.opening;
    if (a.failed || !a.launched) { this.rt.log?.(`voice early: kept ${a.app} (${why}; it was already running)`); return; }
    try {
      await this.rt.run(() => this.rt.engine.plan({ app: a.app, steps: [{ quit: true }], state: "none" }), { reset: false, app: a.app, label: `OpenSkydive early undo ${a.app}` });
      this.rt.log?.(`voice early: quit ${a.app} again (${why})`);
    } catch (e) { this.rt.log?.(`voice early: undo ${a.app} failed: ${e.message}`); }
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

  /** `context` for a run of `text`, with `early` naming the app already opened for it (the action is claimed). */
  into(text, context) {
    const a = this.matching(text, { claim: true });
    return a ? { ...(context && typeof context === "object" ? context : {}), early: a.app } : context;
  }

  keep() {
    for (const [key, a] of this.takes) if (this.now() - a.at > RECENT_MS) this.takes.delete(key);
  }
}

