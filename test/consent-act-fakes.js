// A fake app for the deletion, post and message checks (src/consent/act.js): accessibility lines as the helpers print
// them, element centres, the keyboard focus, and a log of what was sent. Nothing here reaches a real app or person.
import { ConsentGate, consentInputs } from "../src/consent/index.js";

/** rows: [depth, "role (state) label, attrs"]. focus: the helper's typetarget answer. */
export function fakeActApp({ title, rows, focus = null, app = "Shop" }) {
  const sent = [], asked = [];
  const x = {
    title, rows, focus, sent, cap: 0, concurrent: true,
    sizes: new Map([[app, { width: 500, height: 400 }]]),
    lastSize(a) { return this.sizes.get(a) ?? { width: 500, height: 400 }; },
    lastCaptureId() { return `c${this.cap}`; },
    async laneKey(a) { return a; },
    async ax(a) { this.cap++; return [`Window: "${this.title}", App: ${a}.`, `0 standard window ${this.title}`, ...this.rows.map(([d, l], i) => `${"\t".repeat(d)}${i + 1} ${l}`)].join("\n"); },
    async screenText() { return { width: 1000, height: 800, text: [] }; },
    async windowFrame() { return { x: 0, y: 0, width: 500, height: 400 }; },
    // Element i sits at (100, 30 i) in the 500 px frame.
    async op(name, { index }) { if (name !== "element") return {}; const l = this.rows[index - 1]?.[1] ?? ""; return { x: 100, y: 30 * index, label: l.replace(/^\S+(?: \([^)]*\))? /, "").split(",")[0] }; },
    async typeTarget() { return this.focus ?? { found: true, role: "AXTextArea", multiline: true, secure: false, window: this.title }; },
    async hash() { return "h"; }, async frame() { return Buffer.from(""); }, async reset() {},
    client: { async call(op, args) { sent.push([op, args.target ?? args.key ?? args.text]); return {}; } },
  };
  for (const m of ["click", "clickPoint", "clickText", "key", "type", "drag", "dragPoints", "strokes", "scroll", "drawFront"]) x[m] = async (a, ...r) => { sent.push([m, r[0]]); return "ok"; };
  const gate = new ConsentGate({ appWaitMs: 5, timeoutMs: 200 });
  consentInputs(x, gate);
  x.at = (label) => 1 + x.rows.findIndex(([, l]) => l.replace(/^\S+(?: \w+)?(?: \([^)]*\))? /, "").split(",")[0] === label || l.endsWith(` ${label}`));
  x.point = (label) => [100, 30 * x.at(label)];
  x.reply = () => true;
  gate.connect(async (ev) => { if (ev.type === "consent_closed") return; asked.push(ev); await null; const r = await x.reply(ev); if (typeof r === "boolean") gate.settle(ev.consent_id, r, r ? "agreed by click" : "declined"); });
  return { x, gate, sent, asked };
}
export const declined = (kind, reason = "declined") => (e) => e.code === "payment_declined" && e.payment.kind === kind && e.payment.reason === reason;
