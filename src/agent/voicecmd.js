// Voice takes that are not tasks, checked before the intent model (POST /agent/intent):
//   1. Echo. With spoken feedback on, the microphone in voice mode also hears the computer's own voice. The apps
//      send what they said in the last few seconds (`spoken`); a take that is mostly those words is the echo and
//      is left out, so "好的，正在打开相册" never comes back as a new task. A take the user meant (a correction, a
//      new question) has words of its own and passes. Words the user said in the instruction itself do not count
//      as echo: repeating "打开相册" is still a request.
//   2. Voice commands for spoken feedback ("别说话了", "关闭语音", "stop talking"; "打开语音播报" turns it on):
//      answered here without a model, so they never reach a running task as a correction.
//   3. "退出" / "stop" / "never mind" end the voice session (exitcmd.js): {by: "command", exit: "voice" | "app"}.
import { exitCommand } from "./exitcmd.js";

const STOP = [
  /^(?:你?(?:先)?)?(?:别|不要|不用|甭|別|不要再|别再|別再)(?:再)?(?:说话|说了|讲了|讲话|播报|念了|出声|說話|說了|講了|講話|播報|唸了)(?:了)?$/,
  /^(?:闭嘴|閉嘴|安静|安靜|安静点|安靜點|静音|靜音)$/,
  /^(?:关闭|关掉|关了|停止|关|關閉|關掉|關了)(?:语音|語音)(?:反馈|播报|回复|提示|回覆|播報|回饋)?$/,
  /^(?:把)?(?:语音|語音)(?:反馈|播报|回复|播報|回饋|回覆)?(?:关了|关掉|关闭|關了|關掉|關閉)$/,
  /^(?:please )?(?:stop talking|be quiet|quiet|shut up|mute|mute (?:the )?(?:voice|feedback|speech)|(?:turn|switch) off (?:the )?(?:voice|spoken) (?:feedback|replies)|no more talking|don't talk|stop speaking)(?: please)?$/,
];
const START = [
  /^(?:打开|开启|开|打開|開啟|開)(?:语音|語音)(?:反馈|播报|回复|提示|回饋|播報|回覆)$/,
  /^(?:把)?(?:语音|語音)(?:反馈|播报|播報|回饋)(?:打开|开启|打開|開啟)$/,
  /^(?:你?可以)?(?:说话|說話)了$/,
  /^(?:please )?(?:(?:turn|switch) on (?:the )?(?:voice|spoken) (?:feedback|replies)|unmute|you can talk again|speak again)(?: please)?$/,
];

/** The bare words of a take: lowercase, without punctuation, spaces or a trailing 吧/啊. */
export function bare(text) {
  return String(text ?? "").toLowerCase().normalize("NFKC")
    .replace(/[\p{P}\p{S}]+/gu, " ").replace(/\s+/g, " ").trim()
    .replace(/(?:吧|啊|呀|嘛|哈)$/u, "").trim();
}

/** false: turn spoken feedback off; true: on; null: not a voice command. */
export function voiceCommand(text) {
  const latin = bare(text);
  const cjk = latin.replace(/\s+/g, "").replace(/^(?:请你?|麻烦你?|帮我|請你?|幫我)/u, ""); // "请关闭语音反馈" (founder 2026-12-24)
  if (STOP.some((re) => re.test(cjk) || re.test(latin))) return false;
  if (START.some((re) => re.test(cjk) || re.test(latin))) return true;
  return null;
}

/** Units compared: CJK characters one by one, Latin words and numbers whole. */
export function units(text) {
  return bare(text).match(/[\u3400-\u9fff]|[a-z0-9]+/g) ?? [];
}

/** How long after its audio ends a spoken line still counts as echo for the intent check (http.js). */
export const ECHO_MS = 10_000;

/**
 * Is `take` the computer's own voice? `spoken`: what the app said in the last seconds; `said`: the user's own
 * instructions in this conversation. Echo when at least 70% of the take's units come from the spoken lines and,
 * of those, fewer than 70% are words the user said themselves (a repeated request is not echo).
 */
export function isEcho(take, spoken, said = []) {
  const t = units(take);
  const lines = (Array.isArray(spoken) ? spoken : [spoken]).filter((x) => typeof x === "string" && x.trim());
  if (!t.length || !lines.length) return false;
  const heard = new Set(lines.flatMap(units));
  const own = new Set((Array.isArray(said) ? said : [said]).flatMap(units));
  const fromVoice = t.filter((u) => heard.has(u));
  if (fromVoice.length / t.length < 0.7) return false;
  const userWords = fromVoice.filter((u) => own.has(u)).length;
  return userWords / t.length < 0.7;
}

const FILLER = /^(?:好|好的|嗯|啊|哦|噢|对|ok|okay|yes|yeah)$/;
const flat = (text) => units(text).join(" ");

/**
 * A take with the computer's voice in it as well as the user's ("关闭所有标注，好的，这就去办。", founder 2026-12-24:
 * the microphone heard the start of the answer under the user's own words). Clauses that are a run of a line it
 * said lately are dropped, unless they are words of the user's own instructions (`said`); what remains is the take.
 * Returns the take unchanged when nothing is dropped, "" when nothing but its own voice (and filler) is left.
 */
export function stripEcho(take, spoken, said = []) {
  const text = String(take ?? "").trim();
  const lines = (Array.isArray(spoken) ? spoken : [spoken]).filter((x) => typeof x === "string" && x.trim()).map(flat);
  if (!text || !lines.length) return text;
  const own = (Array.isArray(said) ? said : [said]).filter((x) => typeof x === "string").map(flat);
  const clauses = text.split(/(?<=[，,。.!！?？；;、])\s*/u).filter((c) => c.trim());
  const kept = clauses.filter((c) => {
    const u = flat(c);
    if (units(c).length < 2) return true;
    return !lines.some((l) => ` ${l} `.includes(` ${u} `)) || own.some((o) => ` ${o} `.includes(` ${u} `));
  });
  if (kept.length === clauses.length) return text;
  if (kept.every((c) => !units(c).length || FILLER.test(units(c).join("")))) return "";
  return kept.join("").replace(/^[，,。.!！?？；;、\s]+/u, "").trim();
}

/**
 * The verdict for a take before any model sees it, or null. `spoken`/`said` as for isEcho. A voice command
 * answers {instruction: false, by: "command", voice_feedback}; an echo {instruction: false, by: "echo"}.
 */
export function preVerdict(text, { spoken, said } = {}) {
  const command = voiceCommand(text);
  if (command !== null) return { instruction: false, reason: command ? "voice feedback on" : "voice feedback off", by: "command", voice_feedback: command };
  // "退出" / "stop" (exitcmd.js) before the echo check: a "停止" said over the computer's own "…停止…" is still the user's.
  const exit = exitCommand(text);
  if (exit) return { instruction: false, reason: exit === "app" ? "quit the app" : "end voice", by: "command", exit };
  if (spoken && isEcho(text, spoken, said)) return { instruction: false, reason: "the computer's own voice", by: "echo" };
  return null;
}
