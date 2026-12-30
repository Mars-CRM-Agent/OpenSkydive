// Is a voice take meant for the agent? The HUD's voice mode stays on until the user stops it, so the
// microphone also hears talk with other people, thinking aloud and filler words. Each take is checked
// here before it becomes a run or a steer. Pure interjections are dropped without a model call; the
// rest goes to a small model call that sees the task in progress and the agent's last reply, so a
// short answer to the agent ("按等号", "yes, send it") still counts. Without a verdict (no model, a
// timeout, an unreadable answer) the take is judged by its wording (intent-local.js localVerdict): a request
// counts, talk to other people does not (founder 2026-12-25: every sentence said to an audience became a task).
// With `rewrite`, the same call also returns the take cleaned up for the agent ("text"): recognition
// errors fixed against the user's vocabulary, punctuation added, fillers and false starts dropped. One
// call does both, so on-device speech recognition plus this rewrite costs no extra round trip.
// A pause can cut one spoken instruction in two; judged alone, the first part may look like thinking
// aloud and be left out. A left-out take is held for a moment (HeldTake) and shown with the next one
// ("before"): when the model says the new take continues it ("joins"), the two are sent as one.

import { noteAsk, noteAlt, swapAsk } from "./clarify.js";
import { localVerdict } from "./intent-local.js";

export const INTENT_PROMPT = `You sit between an always-on microphone and an agent that operates the user's Mac.
Decide whether the user's latest utterance is meant for the agent.

It is meant for the agent (instruction: true) when it asks the agent to do, change, stop or answer something:
a task, a correction, a follow-up, a reply to a question the agent asked, or a question to the agent.
Short replies count when they answer the agent's last message (e.g. "按等号", "好的，发吧", "yes", "the second one").
A request to operate the Mac or an app (open, click, type, calculate, search, write, send, close...) is meant for
the agent whatever the earlier conversation was about, also when it is loose, polite or said for others to hear
("大家注意，放大这张图", "我们给它换个背景色", "okay folks, zoom in on the chart").
A request about something the user points at on the screen ("I want this effect in our product", "把这个发给…",
"这里改成蓝色") is meant for the agent: OpenSkydive keeps a shot of where they point.

It is not meant for the agent (instruction: false) when it is talk with another person, a phone call, thinking
aloud, a song or video playing, filler words, or words that make no sense as a request.
Users often narrate to viewers, a class or colleagues while the agent works: they explain how the software works,
what is on the screen, what the agent just did, how long things take, or what comes next. Narration is not meant
for the agent even when it begins with or contains an action word: "保存按钮藏在菜单最底下" and "打印之前先预览一下比较好"
describe, "Open the file menu and you'll see it" and "Paste it twice and it breaks" explain. A request asks the
agent to act now and says what to act on; a sentence that tells how something is, usually goes, went or will go
(a fact, a habit, an opinion, an example, a plan for later) is narration. An action named as the subject or
topic of what is said is narration too, even when the sentence opens with it: what follows describes that action (what
it is or was like, what one sees after it) instead of asking for it or for a next step ("打开浏览器，曾经是我每天的第一件事", "打开设置以后，最上面那一行是账号",
"opening the terminal is where most beginners get lost"). So is an action put off or turned down ("打开日历这步回头再说",
"open Mail? no need"). So is an action word followed by how that action
used to be, how long or hard it is, or what it is like ("订张机票以前要跑好几趟售票处", "booking a flight meant three phone calls back then"), and
advice to the listeners about what they themselves should do or watch for ("看的时候注意单位", "that warning can be ignored",
"记得给视频点个赞"): the listener is meant to act, not the agent. A request to the agent names something to do on the
screen now, even with a filler or an address in front ("哎，把这段删了", "alright class, underline the verb", "我们把这个数标出来").
Telling the agent what to do through the audience, in the third person, is a request too: "it", "它" or "他" in
"tell it to…", "have it…", "make it…", "let it…", "ask it to…", "让它…", "叫它…", "请它…" is the agent, also after a call
to look ("viewers, tell it to scroll down", "同学们看过来，叫它把上一步撤销"). Saying what the agent did, does or will do
("watch, it will scroll down", "大家看，它把上一步撤销了") is narration.
When you cannot tell a request from narration, answer false: an action nobody asked for, on the user's screen in
front of an audience, is worse than a request the user repeats.`;

const VERDICT_FORMAT = `

Answer with exactly one JSON object and nothing else: {"instruction": true or false, "reason": "<a few words>"}`;

export const REWRITE_PROMPT = `

Also rewrite the utterance into the clean text the agent should receive, in "text". It came from on-device
speech recognition, so it may contain misheard words: fix words that sound like a term in the user's
vocabulary (use the vocabulary's exact spelling) and homophones that do not fit the request (检查日子 → 检查日志,
"open sky dive" → OpenSkydive when it is in the vocabulary), add punctuation, drop filler words, and when the user
corrects themselves keep only the corrected version. Keep the user's language, meaning and wording otherwise:
never add details, answer the request or translate it. When nothing needs fixing, return it unchanged.
Only when the utterance, as heard, could really mean two different things to act on (a heard word that may be an
app or site name or a different, common word, e.g. "打开 term 后台": the Temu seller center or a terminal), add
"ask": one short question in the user's language naming both meanings. Leave "ask" out whenever one meaning is clear.
"Also heard", when given, is the recognizer's earlier pass over the same speech; the utterance is its final pass.
They differ only where the recognizer was unsure, and neither is always right: the final pass is usually better at
names, numbers and spelling, the earlier pass sometimes keeps a short word the final pass changed (a verb ending, an
article, a split between two words). Judge each place they differ on its own: keep the reading under which the whole
request reads most naturally as what the user wants done, and take nothing that neither pass heard.

Answer with exactly one JSON object and nothing else, keys in this order:
{"instruction": true or false, "reason": "<a few words>", "text": "<the rewritten utterance>", "ask"?: "<question>"}`;

export const JOIN_PROMPT = `

The user said this a moment before, and it was judged not meant for the agent on its own. Speech is cut at
pauses, so the latest utterance may continue it. If it does, judge the two together and add "joins": true
(with a "text", rewrite the whole joined sentence); otherwise add "joins": false.`;

const FILLER = /^(?:[嗯唔啊呃额哦噢喔哈呵诶欸哎唉嘿哼]|um+|uh+|hm+|mm+|ah+|oh+|er+|erm|huh|hmm+)$/i;
const TIMEOUT_MS = 8000;
const READ = /"instruction"\s*:\s*(?:true|false)\b/i;

/** Strips punctuation and spaces; what is left of a filler-only take is a run of interjections. */
export function isFiller(text) {
  const words = String(text).toLowerCase().split(/[\s\p{P}\p{S}]+/u).filter(Boolean);
  if (!words.length) return true;
  return words.every((w) => FILLER.test(w) || [...w].every((c) => FILLER.test(c)));
}

/** Joins two takes: a space between Latin ones, a comma between Chinese ones that have no punctuation. */
export function joinTakes(a, b) {
  const x = String(a).trim(), y = String(b).trim();
  if (!x || !y) return x + y;
  const end = x.at(-1);
  if (/[\p{P}]/u.test(end)) return /[\x00-\x7f]/.test(end) ? `${x} ${y}` : x + y;
  const latin = (c) => /[A-Za-z0-9]/.test(c);
  return latin(end) && latin(y[0]) ? `${x} ${y}` : `${x}，${y}`;
}

/** The last take left out, given to the next take once if that comes within `windowMs`. */
export class HeldTake {
  constructor(windowMs = 8000) { this.windowMs = windowMs; this.held = null; }
  pending(now = Date.now()) { return !!this.held && now - this.held.at <= this.windowMs; }
  hold(text, now = Date.now()) { this.held = { text: String(text).trim().slice(-300), at: now }; }
  take(now = Date.now()) {
    const h = this.held;
    this.held = null;
    return h && now - h.at <= this.windowMs ? h.text : null;
  }
}

/** Reads {"instruction": bool, "text"?: string} out of a model reply; null when the reply does not say. */
export function parseVerdict(reply) {
  const raw = String(reply);
  const block = raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1);
  try {
    const o = JSON.parse(block);
    if (typeof o?.instruction === "boolean") {
      const out = { instruction: o.instruction, reason: typeof o.reason === "string" ? o.reason : "" };
      if (typeof o.text === "string") out.text = o.text;
      if (typeof o.joins === "boolean") out.joins = o.joins;
      if (typeof o.ask === "string" && o.ask.trim()) out.ask = o.ask.trim();
      return out;
    }
  } catch { /* a truncated or chatty reply: fall back to the patterns below */ }
  const m = /"instruction"\s*:\s*(true|false)/i.exec(String(reply));
  if (!m) return null;
  const reason = /"reason"\s*:\s*"([^"]*)"/.exec(String(reply))?.[1] ?? "";
  return { instruction: m[1].toLowerCase() === "true", reason };
}

/**
 * `brain`: a ChatBrain (or a fake with the same turn()), or null when none can classify.
 * `context`: { running?: the instruction in progress, lastAnswer?: the agent's last reply,
 *   before?: a take left out a moment ago, which the new take may continue }.
 * `options`: { rewrite?: also return the cleaned-up take as `text`, vocabulary?: terms to spell right }.
 * Resolves { instruction, reason, by: "filler" | "model" | "fallback", text?, joined? }: text with rewrite,
 * and with joined (the take continues `before`) the whole joined instruction.
 */
export async function classifyIntent(brain, text, context = {}, options = {}) {
  const verdict = await classify(brain, text, context, options);
  const swap = options.rewrite && verdict.instruction !== false && !verdict.ask ? swapAsk(text, verdict.text, options.vocabulary) : null;
  if (swap) verdict.ask = swap;
  noteAsk(text, verdict); // clarify.js: the run of this take asks before it acts
  if (options.rewrite && verdict.instruction !== false) noteAlt(acceptRewrite(text, verdict.text), options.alt); // the run hears of the other hearing
  const { text: rewritten, joins, ...rest } = verdict;
  if (joins && rest.instruction && context.before) {
    const whole = joinTakes(context.before, text);
    return { ...rest, joined: true, text: options.rewrite ? acceptRewrite(whole, rewritten) : whole };
  }
  return options.rewrite ? { ...rest, text: acceptRewrite(text, rewritten) } : rest;
}

/** The rewrite when it is plausible, else the take as heard: a rewrite never loses or invents a command. */
export function acceptRewrite(heard, rewritten) {
  const original = String(heard ?? "").trim();
  const t = typeof rewritten === "string" ? rewritten.trim() : "";
  if (!t || t.length > original.length * 2 + 20) return original;
  return t;
}

async function classify(brain, text, context, options) {
  if (typeof text !== "string" || !text.trim()) return { instruction: false, reason: "empty", by: "filler" };
  if (isFiller(text)) return { instruction: false, reason: "filler words", by: "filler" };
  if (!brain) return localVerdict(text); // intent-local.js: a request-worded take counts, talk does not
  const lines = [];
  if (context.running) lines.push(`Task in progress: ${String(context.running).slice(0, 300)}`);
  if (context.lastAnswer) lines.push(`The agent's last message to the user: ${String(context.lastAnswer).slice(0, 400)}`);
  const vocabulary = (options.vocabulary ?? []).filter((w) => typeof w === "string" && w.trim()).slice(0, 100);
  if (options.rewrite && vocabulary.length) lines.push(`The user's vocabulary: ${vocabulary.join(", ")}`);
  if (context.before) lines.push(`Said a moment before (left out on its own): ${String(context.before).slice(0, 300)}`);
  lines.push(`The user's latest utterance: ${text.trim().slice(0, 600)}`);
  if (options.rewrite && typeof options.alt === "string" && options.alt.trim() && options.alt.trim() !== text.trim()) lines.push(`Also heard: ${options.alt.trim().slice(0, 600)}`);
  // A verdict-only answer opens with "instruction" (VERDICT_FORMAT): the stream is cut once it is read, so the
  // reason's tokens are not waited for. A rewrite or a join needs the rest of the answer.
  const enough = new AbortController(), quick = !options.rewrite && !context.before;
  const signal = quick ? AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), enough.signal]) : AbortSignal.timeout(TIMEOUT_MS);
  let seen = "";
  const onText = quick ? (t) => { seen += t; if (READ.test(seen)) enough.abort(new Error("verdict read")); } : undefined;
  try {
    const out = await brain.turn({
      messages: [{ role: "system", content: INTENT_PROMPT + (context.before ? JOIN_PROMPT : "") + (options.rewrite ? REWRITE_PROMPT : VERDICT_FORMAT) },
        { role: "user", content: lines.join("\n") }],
      signal, ...(onText && { onText }),
    }).catch((e) => { if (enough.signal.aborted) return { text: seen, cut: true }; throw e; });
    const verdict = parseVerdict(out.text);
    if (!verdict) return localVerdict(text, "unreadable verdict");
    return { ...verdict, by: "model" };
  } catch (e) {
    return localVerdict(text, `check failed: ${String(e?.message ?? e).slice(0, 80)}`);
  }
}
