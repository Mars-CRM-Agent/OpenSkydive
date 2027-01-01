// The check before "done": a planner may not end a run on an answer while an app it changed has
// not been looked at again since. The tool result of an action carries the app state, but a model
// that expects success reads it as success (a click above the Dark thumbnail answered "Dark Mode
// has been turned on" while the result said nothing changed). So when the model answers while an
// app it acted on is unobserved, the run asks it once more to observe that app with a screenshot
// and compare it with every part of the request, and to answer only from what it sees.
// observe and wait_for on an app count as looking at it; the gate asks at most MAX_ASKS times a run.
// Looking is not enough with a model that expects success: after the look, Mars-1.8 Ember still
// wrote "I have written the email" over an empty inbox. So once every changed app has been seen,
// an answer gets a verdict (judge.js): one more request, without tools and blind to the run, that
// compares the request part by part with each changed app's first and newest state and replies
// DONE or NOT DONE: <what is missing>. NOT DONE sends the run back to work (at most MAX_VERDICTS
// times); still NOT DONE, the run ends as not done with that reason instead of the model's claim.
// An answer after NOT DONE that changed nothing is judged again (or ends the run as not done): the
// planner repeating its claim never overrules a verdict.
// A request to change something that ends with nothing changed is checked too (idle.js): asked to
// delete duplicate photos, runs answered "no obvious duplicates" over a library holding two identical
// pictures, and one answered so without opening Photos at all (2026-12-21). Such an answer is sent
// back to look first, then to look at a screenshot, and then gets a verdict on that screenshot.
import { highRiskText } from "../executor/highrisk.js";
export { withBrowserNotice } from "../executor/browsers.js"; // for loop.js
import { judgeMessages, parseVerdict } from "./judge.js";
import { IdleCheck } from "./idle.js";
import { lookFor } from "./look.js";
import { webStuck, WEB_PUSH, LOOK_AGAIN } from "./webcheck.js";
import { isNativeTool } from "./native-tools/index.js";
import { makes, RepeatCheck } from "./repeat.js";
import { EarlyCheck } from "./early-check.js";
import { FolderCheck } from "./folder-check.js";
import { leadApp, beyondLead, matchesOpened } from "./early.js";
import { Ledger } from "./ledger.js";
import { onlyAsksScreen } from "../apps/words.js";
import { MissingFiles, DONT_MAKE } from "./missing.js";
import { ChangedWindows, windowOf, withBefore } from "./otherwins.js";
import { appKey } from "./appkey.js";
import { falseClaim, CLAIM_PUSH } from "./speechtext.js"; import { OpenCheck } from "./open-check.js";

const CHANGES = new Set(["click", "type_text", "press_key", "scroll", "draw"]);
const CHECKS = new Set(["observe", "wait_for"]);
// Opening an app is not doing the task in it: a live planner opened Calculator and answered 1024 x 1024
// from its own arithmetic without pressing a key (2026-12-19, 5 of 5 runs on one live model).
const OPENS = new Set(["open_app", "activate_app"]);
export const MAX_ASKS = 2;
export const MAX_VERDICTS = 2;

// An answer that says the task is blocked. A planner reads the recent tasks in its prompt and
// repeated one's "The Mac's screen is locked" without a single look, long after the unlock.
const BLOCKED = /\b(locked|unlock|permission|not (open|running|available|found|visible)|cannot|can't|unable)\b/i;
export const ACT_FIRST = (apps) => `You opened or looked at ${apps} but have not done anything in it. If the request asks you to do something there ` +
  "(calculate, type, change or create something), do it now in that app with its controls, even if the app already seems to " +
  "show the answer: what it showed before you acted may be left from an earlier task. Then observe it and answer only from what " +
  "it shows after your own steps; never give a result from your own knowledge or arithmetic. If the request only asked to open it or to read " +
  "something from it, answer from what you observed.";
// The user only asked to open an app ("打开计算器", "Open Notes"): opening it is the whole task. ACT_FIRST there sent a
// live planner on to do something in the app anyway: after it, runs clicked "new note" and typed one into Notes
// (Mac, 2026-12-25, both "Open Notes" runs with tool logs).
export const openOnly = (said = [], opened, os = process.platform) => said.length > 0 && said.every((t) => {
  const lead = leadApp(t, os);
  return (lead && !beyondLead(t, lead.said)) || matchesOpened(t, opened);
});
export const LOOK_FIRST = "You have not looked at any app in this run, so you cannot know that. What stopped an earlier task may be gone: " +
  "observe the app the request is about (screenshot true), then continue the task or say what you saw.";

// The end text of a run that stays not done, in the language of the user's words (the HUD shows it as is):
// Chinese words (Han, no kana) get a Chinese prefix, any other the English one. The judge writes why in that language.
export const notDone = (why, said = []) => (/\p{Script=Han}/u.test(said.join("")) && !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(said.join("")) ? `未完成：${why}` : `Not done: ${why}`);

// An answer in which the model says the task could not be done, or only partly: it starts with "NOT DONE:" (rule 7 of the
// system prompt) or a Chinese "未完成：" / "无法完成：" / "未能完成：". Such a run ends unfinished (and is refunded, refund.js):
// returns the text the user sees, in the user's words, or null for an answer that claims nothing of the kind.
const CLAIM = /^\s*\**\s*(?:NOT DONE|未完成|无法完成|未能完成)\s*\**\s*[:：]\s*/i;
export const notDoneClaim = (text, said = []) => (CLAIM.test(text ?? "") ? notDone(text.replace(CLAIM, "").trim(), said) : null);
export { unfinished } from "./unfinished.js"; // the same said without the opener (loop.js)

// A call refused because its app is high-risk (executor/highrisk.js) ends the run at once with why, in the user's
// language: the user learns it was refused, and the planner never looks for another way into a browser or terminal.
export const highRiskStop = (results, said = []) => { const hit = results.find((r) => r.failed?.highRisk)?.failed.highRisk; return hit ? highRiskText(hit, said, hit.reason) : null; };

const ok = (text) => !/^(error|failed|cancelled)/.test(text ?? "");
const argsOf = (call) => { try { return JSON.parse(call.function.arguments || "{}"); } catch { return null; } };
const appOf = (call) => argsOf(call)?.app ?? null;

// The judge of an AgentRun (loop.js), or null when it has none: a realtime brain keeps one session per run.
export const judgeOf = (run, signal) => (run.judge && !run.stateful ? { brain: run.brain, said: run.said, signal, emit: run.emit, look: run.observe ? (app, window) => lookFor(run, app, signal, window) : null } : null);

/** Every request only asks what is on the screen: looking is the whole task. */
const onlyLooks = (said) => said.length > 0 && said.every(onlyAsksScreen);

export class Verifier {
  // actFirst: send an answer back once when the run opened an app but acted in none (live planners, loop.js).
  // said: the user's words of this run (AgentRun.said, kept current by steers), as a function.
  // repeat: the earlier run of the thread this request repeats (repeat.js Asked.repeats), or null.
  // early: the app opened while the user was speaking (early.js), or null (early-check.js).
  // folder: true for the known-folder check on this computer (folder-check.js), a FolderCheck (tests), or null.
  constructor({ enabled = true, actFirst = false, said = () => [], repeat = null, early = null, folder = null, page } = {}) { // page: open-check.js readPage on the run's executor
    this.enabled = enabled; this.opens = new OpenCheck(page);
    this.folder = folder === true ? new FolderCheck() : folder;
    this.repeat = new RepeatCheck(repeat);
    this.early = new EarlyCheck(early);
    this.calls = 0; // tool calls the run has made
    this.said = said; // the user's words of the run (webcheck.js)
    this.actFirst = actFirst;
    this.idle = new IdleCheck(said);
    this.opened = new Map(); // lowercased app -> the name the model used: apps opened or observed (OPENS, CHECKS)
    this.acted = false; // any app was changed in this run
    this.made = new Set(); // the tools whose calls made content (repeat.js makes) and ran without error
    this.launched = null; // the app the last open_app started in the background, until it is brought up or quit (front.js)
    this.actAsked = false;
    this.unchecked = new Map(); // lowercased app -> the name the model used
    this.changedAt = new Map(); // lowercased app -> when the run last changed it
    this.asks = 0;
    this.changed = false; // anything changed since the last verdict
    this.verdicts = 0;
    this.rejected = null; // the reason of the last NOT DONE, until a DONE
    this.looked = false; // an app was observed in this run
    this.blockAsked = false;
    this.states = new Map(); // lowercased app -> {app, before, now, changed}; sides are {state, image}
    this.typed = new Map(); // lowercased app -> texts type_text sent there (webcheck.js)
    this.web = new Set(); // lowercased apps open_app opened a url or search in, checked by its own result (weblink.js)
    this.webAsked = false;
    this.freshAsked = false;
    this.ledger = new Ledger(said); // each instruction's steps read by code, for the verdict (ledger.js)
    this.missing = new MissingFiles(); // files the user named that open_app reported missing (missing.js)
    this.okTools = new Set(); // the tools of the run that ran without error (speechtext.js falseClaim)
    this.claimAsked = false;
    this.windows = new ChangedWindows(); // the windows changes were made in, read before a verdict (otherwins.js)
  }

  // A new instruction joined the run: it gets a verdict of its own even after the last one, and an earlier NOT DONE
  // it may correct is judged again with it (judge.js rule 8) instead of ending the run unheard.
  steered() { this.verdicts = Math.min(this.verdicts, MAX_VERDICTS - 1); this.changed = true; }

  // The answer to the instructions so far stands: a later verdict lists them as checked done (ledger.js).
  settle(n) { this.ledger.settle(n); }

  /** The tools that did something in this run; an app opened while the user spoke (early.js) counts as opened. */
  okNow() { return this.early.early ? new Set([...this.okTools, "open_app", "activate_app"]) : this.okTools; }

  // After an answer: {push: message} to send the run back, {end: text} to end it as not done, or
  // null to let the answer stand. judge: judgeOf(run), or null.
  // seenAt: VideoPump.seenAt of a live planner's run, or undefined.
  async review(tools, judge, answer = "", seenAt) {
    this.sawLive(seenAt); this.doneText = null; // the DONE verdict of this answer only (doubt.js)
    // The planner's own NOT DONE over a named file the computer reported missing stands (missing.js): sent back, it made the file.
    if (this.enabled && CLAIM.test(answer) && this.missing.active(judge?.said ?? this.said() ?? [])) return null; const made = this.enabled && !CLAIM.test(answer) ? this.missing.made(judge?.said ?? this.said() ?? [], this.typed) : null; if (made) return made;
    // An answer that says a thing was done that no tool did ("已经重新标好了" after only an observe) goes back once.
    // A run that called no tool at all is early-check.js's (an app opened while the user spoke) or a state report.
    const claim = this.enabled && !this.claimAsked && this.calls > 0 ? falseClaim(answer, this.okNow()) : null;
    if (claim) { this.claimAsked = true; return { push: CLAIM_PUSH(claim) }; } const unopened = this.enabled ? await this.opens.review(answer, judge?.said ?? this.said() ?? []) : null; if (unopened) return unopened;
    if (this.enabled && !this.looked && !this.blockAsked && BLOCKED.test(answer) && tools.some((t) => t.function?.name === "observe")) {
      this.blockAsked = true;
      return { push: LOOK_FIRST };
    }
    const again = this.enabled ? this.repeat.review(this, answer, judge?.said ?? this.said() ?? []) : null;
    if (again) return again;
    const early = this.enabled ? this.early.review(this.calls, judge?.said ?? this.said() ?? []) : null;
    if (early) return early;
    if (this.enabled && this.actFirst && !this.acted && !this.actAsked && this.opened.size && !openOnly(judge?.said ?? this.said() ?? [], this.opened) && !onlyLooks(judge?.said ?? this.said() ?? [])) {
      this.actAsked = true;
      return { push: ACT_FIRST([...this.opened.values()].map((a) => `"${a}"`).join(", ")) };
    }
    // With a judge, the run looks at the changed apps itself: asking the planner to observe costs two model turns.
    if (this.enabled && judge?.look && judge?.brain && this.unchecked.size && this.asks < MAX_ASKS) await this.lookNow(judge);
    const ask = this.ask(tools);
    if (ask) return { push: ask };
    // A browser page that never loaded is not done, whatever the planner or a judge reads into the typed text.
    const said = judge?.said ?? this.said() ?? [];
    const stuck = this.enabled ? webStuck({ states: this.states, typed: this.typed, web: this.web, said, changedAt: this.changedAt }) : null;
    if (stuck?.fresh) { if (!this.freshAsked && tools.some((t) => t.function?.name === "observe")) { this.freshAsked = true; return { push: LOOK_AGAIN(stuck.fresh) }; } }
    else if (stuck && !this.webAsked) { this.webAsked = true; return { push: WEB_PUSH(stuck.en) }; }
    else if (stuck) return { end: notDone(notDone("", said).startsWith("未") ? stuck.zh : stuck.en, said) }; // the user's language
    const idle = this.enabled && !this.acted && !this.rejected ? this.idle.review(this, tools, judge) : null;
    if (idle?.push) return idle;
    // "进入下载文件夹": the file manager's front window must be at that folder's real path, whatever its title says.
    const folder = this.enabled && this.folder && !CLAIM.test(answer) ? await this.folder.review(said, this.opened, judge?.emit) : null;
    if (folder?.push) return folder;
    if (folder?.fact) this.states.set("\0folder", { app: folder.fact.app, before: null, now: { state: folder.fact.state }, changed: false });
    if (!this.enabled || !judge?.brain || (!this.changed && !this.rejected && !idle?.judge && !folder?.fact)) return null;
    if (this.verdicts >= MAX_VERDICTS) return this.rejected ? { end: notDone(this.rejected, judge.said) } : null;
    this.verdicts++;
    this.changed = false;
    // Every app the run read, the changed ones first: an unchanged one may be the source the request names.
    if (judge.look) await this.windows.fill(this.states, judge.look);
    const apps = [...this.states.values()].filter((s) => s.now).sort((a, b) => b.changed - a.changed).map(withBefore);
    const r = await judge.brain.turn({ messages: judgeMessages(judge.said ?? [], apps, this.ledger), tools, toolChoice: "none", signal: judge.signal, onToolCall() {} })
      .catch((e) => { if (judge.signal?.aborted) throw e; judge.emit?.({ type: "verdict", error: e.message }); return null; });
    const v = r ? parseVerdict(r.text) : null;
    if (r) judge.emit?.({ type: "verdict", n: this.verdicts, apps: apps.map((s) => s.app), done: v?.done ?? null, text: (r.text ?? "").slice(0, 2000) });
    if (!v || v.done) { this.rejected = null; this.doneText = v?.done ? r.text : null; return null; } // DONE, or no verdict to be had: the answer stands
    this.rejected = v.why;
    if (this.verdicts >= MAX_VERDICTS) return { end: notDone(v.why, judge.said) };
    return { push: `A check of the screen says the task is not done: ${v.why}. Fix that part in the app itself, ` +
      "then observe the app again before you answer. Do not answer again until the app shows it." + (this.missing.files.length ? ` ${DONT_MAKE}` : "") };
  }

  // One turn's results ({call, text, app?, state?, image?}), in the order they ran.
  note(results) {
    this.calls += results.length;
    this.ledger.note(results); this.opens.note(results);
    for (const r of results) {
      const name = r.call.function.name;
      this.missing.note(name, r.text, argsOf(r.call));
      if (ok(r.text)) this.okTools.add(name);
      if (ok(r.text) && makes(name, argsOf(r.call))) this.made.add(name);
      if (isNativeTool(name) && ok(r.text)) { this.acted = true; this.looked = true; continue; }
      if ((name === "change_settings" || name === "resize_bar") && ok(r.text)) { this.acted = true; this.looked = true; continue; }
      // Writing or drawing on the screen is the change asked for ("在屏幕上写求根公式"): without this the idle check sent
      // such a run to open and observe an app, and the planner then typed the formula into Safari (Mac, 2026-12-25).
      if (name === "mark_screen" && ok(r.text)) { this.looked = true; const a = argsOf(r.call); if (a?.look !== true || (Array.isArray(a?.items) && a.items.length)) this.acted = true; continue; }
      const app = r.app ?? appOf(r.call);
      if (!app || r.kept || /^cancelled/.test(r.text ?? "")) continue; // kept-apps.js: open for the user, nothing to look at; a call that never ran changed nothing
      // One key per app, whatever name a call gives it ("Word", "winword.exe"; appkey.js); opened keeps the name as said.
      const key = appKey(app) || app.toLowerCase(), low = app.toLowerCase();
      if ((OPENS.has(name) || CHECKS.has(name)) && ok(r.text)) this.opened.set(low, app);
      if (CHANGES.has(name)) this.acted = true;
      if (name === "open_app" && ok(r.text)) this.launched = app;
      if (name === "open_app" && ok(r.text) && /"(url|search)"\s*:\s*"\S/.test(r.call.function.arguments ?? "")) { this.web.add(key); this.acted = true; }
      if (name === "type_text") { try { this.typed.set(key, [...(this.typed.get(key) ?? []), String(JSON.parse(r.call.function.arguments).text ?? "")]); } catch {} }
      else if (this.launched?.toLowerCase() === low && (name === "activate_app" || name === "quit_app")) this.launched = null;
      // An action's result is the state after it, so the app counts as changed before that state is kept.
      // A click after which another window of the app shows chose that window (otherwins.js): it changed no content.
      const was = windowOf(this.states.get(key)?.now?.state), shows = windowOf(r.state);
      const switched = name === "click" && !!was && !!shows && was !== shows;
      if (CHANGES.has(name) && r.state && !switched) this.windows.note(key, r.state);
      if (CHANGES.has(name)) { this.unchecked.set(key, app); this.changedAt.set(key, Date.now()); this.changed = true; this.mark(key, app); }
      if (r.state || r.image) this.see(key, app, { state: r.state, image: r.image, at: Date.now() });
      if (CHANGES.has(name)) continue;
      if (CHECKS.has(name) && ok(r.text)) { this.unchecked.delete(key); this.looked = true; }
    }
  }

  see(key, app, side) {
    const s = this.states.get(key) ?? { app, before: null, now: null, changed: false };
    // The first state read before any change is "before", and per window the first one before a change (withBefore).
    if (!s.before && !s.changed) s.before = side;
    const w = windowOf(side.state);
    if (w && !this.windows.has(key, w)) { s.firsts ??= new Map(); if (!s.firsts.has(w)) s.firsts.set(w, side); }
    s.now = side;
    this.states.set(key, s);
  }

  mark(key, app) {
    const s = this.states.get(key) ?? { app, before: null, now: null, changed: false };
    s.changed = true;
    this.states.set(key, s);
  }

  // A live planner sees the app it works on as video (video.js): a frame that went into its session after the
  // run's last change of an app is a look at the result, so it is not sent back to observe that app. Without
  // this a Doubao run that read 5499 off the streamed Calculator was asked to observe, and its second answer
  // dropped the result (2026-12-20).
  sawLive(seenAt) {
    const seen = new Map([...(seenAt ?? [])].map(([k, t]) => [appKey(k) || k, t]));
    for (const key of [...this.unchecked.keys()]) {
      if ((seen.get(key) ?? 0) > (this.changedAt.get(key) ?? Infinity)) { this.unchecked.delete(key); this.looked = true; }
    }
  }

  // Observe every unchecked app (screenshot) for the verdict; an app that cannot be read stays unchecked for ask().
  // A run out of turns (budget.js pauseRun): one verdict on what the changed apps show now. Asked for three edits in one
  // sentence, a Mac run finished all three but spent its 40 turns finding the second TextEdit window and was reported
  // failed (2026-12-26). Returns true for DONE, false for NOT DONE, null when there is nothing to judge.
  async verdictNow(judge, tools = []) {
    if (!this.enabled || !judge?.brain || !this.acted) return null;
    if (judge.look && this.unchecked.size) await this.lookNow(judge);
    const apps = [...this.states.values()].filter((s) => s.now).sort((a, b) => b.changed - a.changed).map(withBefore);
    if (!apps.length) return null;
    const r = await judge.brain.turn({ messages: judgeMessages(judge.said ?? [], apps, this.ledger), tools, toolChoice: "none", signal: judge.signal, onToolCall() {} })
      .catch((e) => { if (judge.signal?.aborted) throw e; judge.emit?.({ type: "verdict", error: e.message }); return null; });
    const v = r ? parseVerdict(r.text) : null;
    if (r) judge.emit?.({ type: "verdict", n: "out of turns", apps: apps.map((s) => s.app), done: v?.done ?? null, text: (r.text ?? "").slice(0, 2000) });
    return v ? v.done : null;
  }

  async lookNow(judge) {
    this.asks++;
    const apps = [...this.unchecked.entries()];
    const seen = await Promise.all(apps.map(([, app]) => judge.look(app).catch(() => null)));
    apps.forEach(([key, app], i) => {
      const r = seen[i];
      if (!r?.state && !r?.image) return;
      this.see(key, app, { state: r.state, image: r.image, at: Date.now() });
      this.unchecked.delete(key);
      this.looked = true;
    });
  }

  // The message that sends the model back to check, or null when its answer may stand.
  // tools: the tools of this run; without observe there is nothing to check with.
  ask(tools = []) {
    if (!this.enabled || !this.unchecked.size || this.asks >= MAX_ASKS) return null;
    if (!tools.some((t) => t.function?.name === "observe")) return null;
    this.asks++;
    const apps = [...this.unchecked.values()].map((a) => `"${a}"`).join(", ");
    return `Before you answer, check the result yourself: you changed ${apps} and have not looked at it since. ` +
      `Call observe with screenshot true on ${this.unchecked.size > 1 ? "each of them" : "it"} (and on any other app the request names), ` +
      `then compare what you see with every part of the user's request. Say the task is done only if that observation shows it; ` +
      `if it does not, keep working, or say plainly what is not done.`;
  }
}
