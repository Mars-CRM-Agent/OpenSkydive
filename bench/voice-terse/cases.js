// Cases and counts for the live voice feedback check (bench/voice-terse/live.js). Every instruction is invented
// and only touches the calculator, the screen overlay or OpenSkydive's own voice: nothing is deleted, sent or bought.
//   say: what the take says, in order; at: seconds from the take's start for each line (the voice file's timeline).
//   ok(round): did the case do what was asked (from the run traces and the spoken lines).
import { falseClaim, ack, offerAt } from "../../src/agent/speechtext.js";
import { repeatOf } from "../../src/agent/voicegate.js";

const any = (r, name) => r.tasks.some((t) => t.tools.some((x) => x.name === name && x.state === "done"));
// An app opened: a web search for the name ({app: "browser"}) is a fallback, not the missing app.
const opened = (r) => r.tasks.some((t) => t.tools.some((x) => x.name === "open_app" && x.state === "done" && x.args?.app !== "browser"));
const spokenAll = (r) => r.lines.map((l) => l.text).join(" ");
export const CASES = {
  five: { say: ["打开计算器。", "在计算器里算一下十二乘以八。", "再加上一百。", "现在几点了？", "把计算器清零。"], at: [0, 9, 18, 27, 36],
    heard: ["在计算器里算一下12乘以8", "再加上100"], ok: (r) => r.tasks.length >= 4 && r.tasks.every((t) => t.ok) },
  open: { say: ["打开计算器。"], at: [0], ok: (r) => r.tasks.some((t) => t.ok) }, // early.js may open it before the run: no open_app call
  mark: { say: ["在屏幕上把计算器的等号键圈出来。"], at: [0], app: true, ok: (r) => any(r, "mark_screen") || any(r, "draw") },
  analyze: { say: ["看一下屏幕，计算器上现在显示的是几？"], at: [0], app: true, ok: (r) => r.tasks.some((t) => t.ok) && r.lines.length > 0 },
  voice: { say: ["把你的声音换成男声。"], at: [0], ok: (r) => any(r, "change_settings") },
  fail: { say: ["打开星河绘图这个应用。"], at: [0],
    ok: (r) => !opened(r) && /没|未|无法|不能|找不到|不存在|not/u.test(spokenAll(r)) },
  interrupt: { say: ["介绍一下计算器这个应用都能做什么。", "好了，换个事，在计算器里算一下六乘以七。"], at: [0, 9],
    // The second sentence may run as its own task or be steered into the first one; either way 42 must be said.
    heard: ["在计算器里算一下6乘以7"], ok: (r) => r.tasks.some((t) => t.ok) && /42|四十二/u.test(spokenAll(r)) },
  speaker: { say: ["打开计算器。", "在计算器里算一下九乘以九。", "把计算器清零。"], at: [0, 12, 24], speaker: true,
    heard: ["在计算器里算一下9乘以9"], ok: (r) => r.tasks.length >= 3 && r.tasks.every((t) => t.ok) },
};

// A repeat: an earlier result said again, as the whole line or as one of its clauses ("12乘以8是96；再加上100是196。").
const clauses = (t) => String(t ?? "").split(/[；;，,。！!？?]/u).filter((x) => x.trim().length >= 4);
export const repeated = (t, earlier) => earlier.some((p) => repeatOf(t, p) || clauses(t).some((c) => clauses(p).some((q) => repeatOf(c, q))));
const bare = (s) => String(s ?? "").replace(/[\p{P}\p{S}\s]+/gu, "");
// The computer's words as a task or a steer: a 4-character window of an earlier spoken line that matches 3 of 4
// characters in place in the instruction, where those 4 characters are not part of a scripted line; 2 of 4 when nothing
// in the instruction is a scripted line. The recognizer writes its voice with other characters ("计算器已打开" heard as
// "地砖器一打开", "计算器已清零" as "寄存器已经0了", Windows 2026-12-27), so exact matches missed both.
const inPlace = (a, b) => [...a].filter((ch, i) => ch === b[i]).length;
export function selfWords(instruction, lines, said) {
  const b = bare(instruction), script = said.map(bare), wins = [];
  for (let j = 0; j + 4 <= b.length; j++) wins.push(b.slice(j, j + 4));
  const own = wins.filter((w) => !script.some((s) => s.includes(w))), need = own.length === wins.length ? 2 : 3;
  return own.some((w) => lines.some((l) => { const x = bare(l); for (let i = 0; i + 4 <= x.length; i++) if (inPlace(x.slice(i, i + 4), w) >= need) return true; return false; }));
}
// Flaws of a spoken line: cut (no sentence end), english (mostly Latin letters, app names aside), rawname (an app by
// its English or file name in a Chinese line).
const ended = (t) => /[。！？.!?…]["'”’」』）)]*\s*$/u.test(t);
const latin = (t) => { const u = t.replace(/OpenSkydive/g, "").replace(/calculator\S*/gi, ""); return (u.match(/[A-Za-z]/g) ?? []).length > (u.match(/\p{Script=Han}/gu) ?? []).length; };
const rawName = (t) => /\p{Script=Han}/u.test(t) && /calculator|\.exe\b/i.test(t);

/** Counts for one round: lines spoken, characters, 好的, repeats, false done claims, own words taken as a task. */
export function count(c, round) {
  const said = [...c.say, ...(c.heard ?? [])];
  const lines = round.lines, texts = lines.map((l) => l.text);
  const repeats = texts.filter((t, i) => repeated(t, texts.slice(0, i).filter(ended))).length; // a cut "计算器已" is no earlier result
  const okByRun = new Map(round.tasks.map((t) => [t.id, new Set(t.tools.filter((x) => x.state === "done").map((x) => x.name))]));
  const falseDone = lines.filter((l) => falseClaim(l.text, okByRun.get(l.run) ?? new Set())).length;
  // Steers count too: own words often reach a running task as an added instruction ("寄存器已经0了", speaker r2).
  const heard = round.tasks.flatMap((t) => [{ text: t.instruction, at: t.at }, ...(t.steers ?? [])]).filter((h) => h.text);
  const self = heard.filter((h) => selfWords(h.text, lines.filter((l) => l.at < h.at).map((l) => l.text), said)).length;
  // A line cut by the next instruction of the interrupt case is the cut it asks for, not a flaw.
  const cut = texts.filter((t, i) => !ended(t) && !(c === CASES.interrupt && i === 0)).length;
  const english = texts.filter(latin).length, rawname = texts.filter(rawName).length;
  return {
    lines: lines.length, chars: texts.reduce((n, t) => n + bare(t).length, 0),
    ok_word: texts.join("").split("好的").length - 1, acks: texts.filter((t) => ack(t)).length,
    offers: texts.filter((t) => offerAt(t) >= 0).length, repeats, false_done: falseDone, self, cut, english, rawname,
    success: !!c.ok(round), task_s: round.tasks.map((t) => t.ms == null ? null : +(t.ms / 1000).toFixed(1)),
  };
}
