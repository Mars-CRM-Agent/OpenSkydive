// Terminals, SSH clients and password managers (highrisk.js neverOpened) in the built-in agent's runs: one opens only when
// the user typed, in OpenSkydive's own app, a request to open that very app. It is then started or brought to the front and
// nothing more: no click, key or text goes to it, and what it shows is not read back.
// Who asked is what the program knows, never what a planner says: the apps mark each instruction's source
// (context.input), and the names are looked for in the words the user typed.
//   "typed"     the command bar's field, sent as typed
//   "voice"     a voice take (stage.js spoken)
//   "dictated"  words that came from a take another way (sent from the field while it listens, a take kept for later)
//   none        another client of POST /agent: refused by the planner route, as for every outside agent (tools.js toPlan)
import { neverOpened, neverOpenedText } from "../executor/highrisk.js";
import { exactly, openPhrases } from "../apps/words.js";
import { describeApp, findApp, idsOf } from "../apps/resolve.js";

const OPENS = new Set(["open_app", "activate_app"]), READS = new Set(["observe", "wait_for"]);
const EXACT = new Set(["id", "name", "alias"]);
const JOIN = /\s*(?:和|跟|与|以及|还有|、|\+|&|\bor\b)\s*/i;
// What may follow the name in the same clause: the work wanted there ("打开终端运行 ls", "open Terminal to run ls").
const WORK = /^(?:窗口|应用|软件)?\s*(?:里|中|来|去|并|再|然后)?\s*(?:运行|执行|输入|敲|跑|连|登录|查)|^(?:window|app)?\s*(?:to|and|in the (?:background|foreground)|on (?:my|this))\b/i;
const QUOTED = /[“"「『《]([^“”"「」『』《》]*)[”"」』》]/g;

const typedIn = (context) => context?.input === "typed";
const spokenIn = (context) => context?.input === "voice" || context?.input === "dictated";
/** A context for words that came by voice, when their sender did not say so. */
export const heardContext = (context) => ({ ...context, input: context?.input ?? "dictated" });

// The Start menu and the Dock name editions: "PowerShell 7 (x64)", "Windows PowerShell (x86)", "Developer PowerShell for VS 2022".
const edition = (s) => String(s ?? "").trim().replace(/\s*\((?:x64|x86|arm64)\)$/i, "").replace(/\s+for VS \d+$/i, "").replace(/^developer\s+/i, "").replace(/\s+\d+(?:\.\d+)*$/, "");
const byName = (s) => neverOpened(s) ?? neverOpened(edition(s));

/** The kept app `app` (a name, an id or an entry of the app list) stands for: {kind, name}, or null. */
export function keptHit(app, list = []) {
  if (app && typeof app === "object") return [app.name, ...idsOf(app)].map(byName).find(Boolean) ?? null;
  const direct = byName(app);
  if (direct || typeof app !== "string" || !app.trim()) return direct;
  const f = findApp(app, list);
  return f.app && EXACT.has(f.how) ? keptHit(f.app) : null;
}

// One app, one name: "Terminal" (终端) on Windows is Windows Terminal.
const nameOf = (hit, os) => { const n = hit.name.replace(/ \(macOS\)$/, ""); return os === "win32" && n === "Terminal" ? "Windows Terminal" : n; };

// The kept app a phrase after "open" names, with nothing else in it but the work wanted there.
function phraseHit(phrase, list, work) {
  const s = exactly(phrase);
  if (!s || (/[\\/]/.test(s) && !/\.(?:exe|app)$/i.test(s))) return null; // a folder or file of that name
  const whole = keptHit(s, list);
  if (whole || !work) return whole;
  for (let i = s.length - 1; i >= 2; i--) {
    if (/[a-z0-9]/i.test(s[i - 1]) && /[a-z0-9]/i.test(s[i])) continue; // inside a word
    const hit = neverOpened(s.slice(0, i).trim());
    if (hit) return WORK.test(s.slice(i).trim()) ? hit : null;
  }
  return null;
}

// The kept apps these words ask to open, by name. Matching a phrase goes over the whole app list (0.1 s for 242 apps,
// Windows test PC), and waiting() asks about every terminal and password manager on it, several times a run: each
// sentence is matched once per list.
const asked = new WeakMap(); // app list -> Map(os and words -> names)
function askedNames(text, list, os) {
  let known = asked.get(list);
  if (!known) asked.set(list, known = new Map());
  const key = `${os}\0${list.length}\0${text}`;
  if (!known.has(key)) known.set(key, namesIn(text, list, os));
  return known.get(key);
}

function namesIn(text, list, os) {
  // Text in quotes is something to write or find, unless it is only the app's name.
  const words = text.replace(QUOTED, (all, q) => (keptHit(q.trim(), list) ? q : " "));
  return new Set(openPhrases(words).flatMap(({ phrase, led }) => phrase.split(JOIN).map((p) => phraseHit(p, list, led)).filter(Boolean).map((h) => nameOf(h, os))));
}

/** Do these words of the user ask to open the kept app `hit`? A mention ("不要打开终端", "what is Terminal") does not. */
export const asksToOpen = (text, hit, { list = [], os = process.platform } = {}) => askedNames(String(text ?? ""), list, os).has(nameOf(hit, os));

/** May the direct route (direct.js) open `app`? Spoken words never open a kept app. */
export const directMayOpen = (app, context) => !spokenIn(context) || !keptHit(app);

export class KeptApps {
  constructor(run, { context, words, os = process.platform } = {}) {
    Object.assign(this, { run, os, typed: typedIn(context) ? [words ?? run.instruction] : [], marked: !!context?.input, tried: new Set(), sentBack: false });
  }

  get list() { return this.run.aim?.list ?? []; }

  /** New words while the run works. */
  heard(text, context) { if (typedIn(context)) this.typed.push(text); if (context?.input) this.marked = true; }

  asked(hit) { return this.typed.some((t) => asksToOpen(t, hit, { list: this.list, os: this.os })); }

  /** May the run itself show `app` at its end (aim.js arrive)? */
  mayShow(app) { const hit = keptHit(app); return !hit || !this.marked || this.asked(hit); }

  /** The apps of this computer the user typed to open and the run has not tried to open, at most 3. */
  waiting() {
    if (!this.typed.length || this.run.aim?.request?.ask) return []; // which one is still a question
    const r = this.run.aim?.request?.app, left = (a) => { const hit = keptHit(a); return !!hit && !this.tried.has(nameOf(hit, this.os)) && this.asked(hit); };
    return r && keptHit(r) ? [r].filter(left) : this.list.filter(left).slice(0, 3);
  }

  // A planner that remembers an earlier refusal answers that it never opens terminals, without a call (Windows, 2027-01-01).
  // So it is told what the program decided, and sent back once when it still opened nothing.
  note() {
    const l = this.waiting();
    return l.length ? `[The user typed a request to open ${l.map(describeApp).join(" or ")}. OpenSkydive allows that for this request, whatever an earlier task said: open it with open_app and this id. Only opening it: nothing in it is read, clicked or typed]` : "";
  }

  back() { const text = this.sentBack ? "" : this.note(); if (text) this.sentBack = true; return text ? { push: `You have not done this yet. ${text}. Then answer.` } : null; }

  /** The plan of a call on a kept app: {open, front, kept} for one the user typed to open, {error}, or null for any other call. */
  plan(name, args = {}) {
    if (!OPENS.has(name) && !READS.has(name)) return null;
    const hit = keptHit(args.app, this.list);
    if (!hit) return null;
    if (READS.has(name)) return this.run.thread?.keptOpen?.has(hit.kind) ? { error: openedText(hit) } : null;
    // A file or an address given along is work in the app (a script runs), not opening it.
    if (args.file || args.url || args.search || !this.asked(hit)) return { error: neverOpenedText(hit) };
    this.tried.add(nameOf(hit, this.os));
    return { open: args.app, front: true, kept: hit };
  }
}

/** What the thread's runs opened this way is not read by them later either. */
export const noteKept = (thread, app) => { const hit = keptHit(app); if (thread && hit) (thread.keptOpen ??= new Set()).add(hit.kind); };

const openedText = (hit) => `refused: ${hit.name} is a ${hit.kind === "password" ? "password manager" : "terminal"}. It was opened because the user asked for that; what it shows is not read, and nothing is clicked or typed in it. ` +
  "If the user only asked to open it, answer that it is open. Otherwise say, in their language, that they do the rest there themselves; do not try another way.";

/** Opens a kept app the user typed to open: in front, read back from the system's window list only. */
export async function openKept(run, { open: app, kept }, { signal, openApp }) {
  noteKept(run.thread, kept.name);
  const label = `OpenSkydive activate_app ${app} (foreground)`;
  await run.rt.run(() => (run.aim ? run.aim.open(app, { front: true, signal }) : openApp(app, { front: true })), { reset: false, exclusive: true, label });
  return { kept: true, text: `ok: ${app} is open in front of the user. It is theirs to use from here: its contents are not read, and nothing is clicked or typed in it` };
}

/** Puts the rule into a run the user started (RunManager.start). `words`: the sentence as typed, when the run got a part of it. */
export function keptStart(run, context, words, opts) {
  const kept = run.kept = new KeptApps(run, { context, words, ...opts }), steer = run.steer.bind(run);
  run.steer = (text, more, ...rest) => { kept.heard(text, more); return steer(text, more, ...rest); };
  const screen = run.screen, review = run.verifier?.review.bind(run.verifier);
  run.screen = async () => [await screen?.(), kept.note()].filter(Boolean).join("\n");
  if (review) run.verifier.review = async (...a) => kept.back() ?? review(...a);
  return kept;
}
