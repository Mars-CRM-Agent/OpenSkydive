// Spoken feedback for the command bar (founder 2026-12-21: "操作完成后告知用户操作进度和情况，与用户进行实时对话").
// The service decides what to say; the apps only speak it (SpeechOutput.swift, SpeechOutput.cs), so macOS and
// Windows say the same words. A run publishes `speak` events beside its own:
//   {type: "speak", run_id, kind: "start" | "steer" | "progress", text, lang}
// and its final event carries `spoken`: the answer cut to what is worth saying aloud. The apps put the result
// card's credit sentences (CloudFallbackText) before `spoken`, so voice and card never disagree on credits.
// Lines are short and natural: an acknowledgement as the run starts, a progress line when the task moves to
// another app or stays quiet for a long time, never more often than PROGRESS_GAP_MS. The language follows the
// user's words (a Chinese instruction is answered in Chinese whatever the UI language), Traditional when the
// instruction is written in Traditional characters.

export const PROGRESS_GAP_MS = 8000;
export const QUIET_MS = 25000;
export const FIRST_APP_GAP_MS = 2500; // after a generic acknowledgement the first app is named sooner
const QUIET_TIMES = 2;
const START_MAX = 22; // CJK characters of the instruction repeated in the acknowledgement
const START_MAX_LATIN = 48;
const ANSWER_MAX = 60; // CJK characters of the answer spoken (about 12 s); Latin text gets twice as many characters
const POLITE = /^(?:请你?|麻烦你?|帮我|帮忙|给我|你|能不能|可不可以|可以|能|劳驾|請你?|幫我|幫忙|給我|could you|can you|would you|please|hey)\s*/i;
const ACTION = /^(?:打开|關閉|关闭|打開|搜索|搜尋|查找|查一下|查|找|写|寫|发|發|发送|發送|播放|计算|計算|算|新建|创建|建立|删除|刪除|复制|複製|粘贴|貼上|输入|輸入|点|點|选|選|看|翻译|翻譯|整理|保存|儲存|下载|下載|设置|設定|切换|切換|画|畫|回复|回覆|添加|新增|加|改|换|換|把|将|將|在|去|用|做|给|給)/;
const TRAD = /[開關這為們說話請幫裡後點時麼個來對發會還應該經過圖書寫訊號網頁圖檔錄視聽讀變體與從見計].*/;

const LINES = {
  "zh-Hans": {
    startAction: (x) => `好的，正在${x}`, startOther: () => "好的，马上处理", startLong: () => "好的，这就去办",
    steer: () => "好的，按你说的改", open: (app) => `正在打开${app}`, inApp: (app) => `正在用${app}`,
    quiet: () => "还在处理，请稍等",
  },
  "zh-Hant": {
    startAction: (x) => `好的，正在${x}`, startOther: () => "好的，馬上處理", startLong: () => "好的，這就去辦",
    steer: () => "好的，照你說的改", open: (app) => `正在打開${app}`, inApp: (app) => `正在用${app}`,
    quiet: () => "還在處理，請稍等",
  },
  en: {
    startAction: (x) => `On it: ${x}.`, startOther: (x) => `On it: ${x}.`, startLong: () => "On it.",
    steer: () => "Got it, changing course.", open: (app) => `Opening ${app}.`, inApp: (app) => `Working in ${app}.`,
    quiet: () => "Still working on it.",
  },
};

export const hasCJK = (s) => /[\u3400-\u9fff]/.test(String(s ?? ""));

/** The language spoken back: the user's words decide; `fallback` (the app's) only for words with no letters. */
export function speechLang(text, fallback = "en") {
  const s = String(text ?? "");
  if (hasCJK(s)) return TRAD.test(s) ? "zh-Hant" : "zh-Hans";
  if (/[A-Za-z]/.test(s)) return "en";
  return LINES[fallback] ? fallback : "en";
}

/** {lang} of a run's words for its final event: the apps write the result card's own sentences in it, so a Chinese
 *  instruction gets an all-Chinese card whatever the interface language (v0.1.36 mixed them). null without letters. */
export const wordsLang = (words) => (/[A-Za-z\u3400-\u9fff]/.test(String(words ?? "")) ? { lang: speechLang(words) } : null);

/** The acknowledgement as a run starts: "好的，正在打开相册" for 打开相册, "On it: open Photos." in English. */
export function startLine(instruction, lang = speechLang(instruction)) {
  const L = LINES[lang] ?? LINES.en;
  let x = String(instruction ?? "").replace(/\s+/g, " ").trim();
  for (let i = 0; i < 3; i++) x = x.replace(POLITE, "");
  x = x.replace(/[。.!！?？~～]+$/u, "").replace(/(?:吧|啊|呀|哦|一下吧)$/u, "");
  if (!x) return L.startLong();
  if (lang === "en") {
    if (x.length > START_MAX_LATIN) return L.startLong();
    return L.startAction(x.charAt(0).toLowerCase() + x.slice(1));
  }
  if ([...x].length > START_MAX || /[，,；;。]/.test(x)) return L.startLong();
  return ACTION.test(x) && !/^(?:把|将|將|在|用|给|給)/.test(x) ? L.startAction(x) : L.startOther();
}

/** The answer cut for speech: markdown and code dropped, the first sentences up to about ANSWER_MAX characters. */
export function briefAnswer(text) {
  let s = String(text ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!?\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, "")
    .replace(/[`*_#>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (s.startsWith("Error: ")) s = s.slice(7);
  const max = hasCJK(s) ? ANSWER_MAX : ANSWER_MAX * 2;
  if (s.length <= max) return s;
  const sentences = s.match(/[^。！？!?；;]+[。！？!?；;]?|[^.]+(?:\.(?=\s|$)|$)/gu) ?? [s];
  let out = "";
  for (const part of sentences) {
    if (out && (out + part).length > max) break;
    out += part;
  }
  if (out.length > max) out = out.slice(0, max).replace(/[，,、\s]+[^，,、\s]*$/u, "") + "…";
  return out.trim();
}

const appName = (args) => {
  const a = args && typeof args === "object" ? (args.app ?? args.name ?? args.bundle_id ?? args.bundleId) : null;
  return typeof a === "string" && a.trim() ? a.trim().replace(/^com\.apple\./, "").slice(0, 40) : null;
};

/**
 * Follows the published events and says what is worth saying. `publish(ev)` sends a speak event; `now()` and
 * `timer` are injected by tests. One Narrator serves the RunManager: runs replace each other.
 */
export class Narrator {
  constructor(publish, { defer = queueMicrotask, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout, instructionOf = () => null } = {}) {
    Object.assign(this, { publish, defer, now, setTimer, clearTimer, instructionOf });
    this.runs = new Map(); // run_id -> {lang, lastAt, app, timer}
    this.ended = new Set(); // runs whose late events say nothing
  }

  observe(ev) {
    if (!ev || ev.type === "speak" || !ev.run_id || ev.source === "mcp") return;
    const id = ev.run_id;
    let r = this.runs.get(id);
    if (!r) {
      if (this.ended.has(id)) return;
      if (ev.type === "final" || (ev.type === "status" && ["done", "error", "stopped"].includes(ev.state))) return;
      r = { lang: "en", lastAt: this.now(), app: null, timer: null, quiet: 0, generic: true };
      this.runs.set(id, r);
      if (this.runs.size > 20) this.runs.delete(this.runs.keys().next().value);
      // The run is registered right after its first event: read its instruction a moment later.
      this.defer(() => this.begin(id, r));
    }
    // A run that starts as a steer (a take that continues a finished run) has only its start line to say, in the
    // words' language; its language is not known yet here, so "Got it, changing course." would be English (v0.1.36).
    if (ev.type === "status" && ev.message === "steered") return r.started ? this.say(id, r, "steer", LINES[r.lang].steer()) : undefined;
    if (ev.type === "final" || (ev.type === "status" && ["done", "error", "stopped"].includes(ev.state))) return this.end(id);
    if (ev.type === "tool" && ev.state === "started") {
      const app = appName(ev.args);
      if (app && app !== r.app) {
        const first = r.app === null;
        r.app = app;
        const L = LINES[r.lang];
        this.progress(id, r, ev.name === "open_app" || ev.name === "launch_app" ? L.open(app) : L.inApp(app), first);
      }
    }
  }

  begin(id, r) {
    if (this.runs.get(id) !== r) return;
    const instruction = this.instructionOf(id) ?? "";
    r.lang = speechLang(instruction);
    r.started = true;
    const L = LINES[r.lang], start = startLine(instruction, r.lang);
    r.generic = start === L.startLong() || start === L.startOther("");
    this.say(id, r, "start", start);
  }

  /** A progress line, unless one was said within PROGRESS_GAP_MS (the start line counts). */
  progress(id, r, text, first = false) {
    if (this.now() - r.lastAt < (first && r.generic ? FIRST_APP_GAP_MS : PROGRESS_GAP_MS)) return;
    this.say(id, r, "progress", text);
  }

  say(id, r, kind, text) {
    if (!text) return;
    r.lastAt = this.now();
    this.publish({ type: "speak", run_id: id, kind, text, lang: r.lang, t: r.lastAt });
    this.clearTimer(r.timer);
    if (r.quiet >= QUIET_TIMES) return;
    r.timer = this.setTimer(() => { if (this.runs.get(id) === r) { r.quiet++; this.say(id, r, "progress", LINES[r.lang].quiet()); } }, QUIET_MS);
    r.timer?.unref?.();
  }

  end(id) {
    const r = this.runs.get(id);
    if (r) this.clearTimer(r.timer);
    this.runs.delete(id);
    this.ended.add(id);
    if (this.ended.size > 50) this.ended.delete(this.ended.values().next().value);
  }
}
