// What each instruction of a run did, read by code from the tool results, for the verdict (judge.js).
// A run that takes new instructions while it works (steer) used to be judged on its last screen against
// every instruction at once: "scroll up, circle this and mark it again", then "scroll further", then
// "clear everything on the screen" was judged NOT DONE because the last screen showed no circles and no
// scroll it could see, although each step had run and the last instruction asked for exactly that screen
// (trace 2026-12-25, deepseek-v4.1-flash). The ledger gives the judge, per instruction in order:
// - the steps that leave no lasting trace (a scroll, a mark that fades) with their results, so they are
//   judged by what ran, not by the last frame;
// - OpenSkydive's own drawings on the screen (mark_screen), which app screenshots never show;
// - the instructions already checked done earlier in the run (settle), which a later one does not reopen.
// Only these steps: a click or typed text that "ran ok" says nothing about its effect, so those stay
// judged from the app's state (verify.js), and a run that did not do the work still ends NOT DONE.

const ok = (text) => !/^(error|failed|cancelled)/.test(text ?? "");
const argsOf = (call) => { try { return JSON.parse(call.function.arguments || "{}"); } catch { return {}; } };
const clip = (s, n = 60) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

export class Ledger {
  // said: the user's words of the run, as a function (AgentRun.said, kept current by steers).
  constructor(said = () => []) {
    this.said = typeof said === "function" ? said : () => said;
    this.steps = []; // {n: the instruction it followed (1-based), line}
    this.board = null; // {items, texts, n} drawn, {items: 0, n} cleared, or null when this run never drew
    this.settled = 0; // instructions 1..settled were checked done earlier in the run
  }

  now() { return Math.max(1, this.said().length); }

  // One turn's results ({call, text}), in the order they ran.
  note(results) {
    const n = this.now();
    for (const r of results) {
      const name = r.call?.function?.name, a = argsOf(r.call);
      // The apps drop a board when the window under it scrolls (point/board-mark.js anchor): a scroll after drawing wipes it.
      if (name === "scroll" && ok(r.text) && this.board?.items) this.board = { items: 0, n: this.board.n, dropped: true };
      if (name === "scroll") this.steps.push({ n, line: `scrolled ${a.direction ?? ""} ${a.pages ?? 1} page(s) in ${a.app ?? "the app"}: ${ok(r.text) ? "ran" : "failed"}`.replace(/\s+/g, " ") });
      if (name !== "mark_screen" || !ok(r.text)) continue;
      if (a.clear === true) { this.board = { items: 0, n }; this.steps.push({ n, line: "cleared OpenSkydive's drawings on the screen: ran" }); }
      const items = Array.isArray(a.items) ? a.items : [];
      if (items.length) {
        const texts = items.filter((i) => i?.type === "text" && i.text).map((i) => clip(i.text, 40));
        this.board = { items: items.length, texts, n };
        this.steps.push({ n, line: `drew ${items.length} item(s) on the screen: ran` });
      } else if (a.look !== true && a.clear !== true) {
        this.steps.push({ n, line: `showed a ${a.shape ?? "ring"} mark on the screen for a few seconds${a.label ? ` ("${clip(a.label, 40)}")` : ""}: ran` });
      }
    }
  }

  // The instructions so far were judged done (their answer stands): a later verdict does not judge them again.
  settle(n = this.said().length) { this.settled = Math.max(this.settled, n); }

  // Lines for the verdict request, or [] when there is nothing to add to the request and the states.
  lines() {
    const out = [];
    if (this.steps.length) out.push(`Steps that leave no lasting trace, read by code from their results (not from anyone's claim), with the instruction each followed:\n${this.steps.map((s) => `- after instruction ${s.n}: ${s.line}`).join("\n")}`);
    if (this.board) {
      out.push(`OpenSkydive's own drawings on the user's screen now (an overlay that the app screenshots do not show), read by code: ${this.board.items
        ? `${this.board.items} item(s) drawn after instruction ${this.board.n}${this.board.texts.length ? `, with the text ${this.board.texts.map((t) => `"${t}"`).join(", ")}` : ""}`
        : this.board.dropped ? `none, the drawings made after instruction ${this.board.n} went away when the window under them scrolled` : `none, cleared after instruction ${this.board.n}`}.`);
    }
    return out;
  }
}
