// Live check of the payment question (docs/payment-consent.md) on macOS and Windows, on made-up pages only:
//   node test/e2e-consent.js --url <service> --app <browser> --open "<command with {page}>" [--runs 3] [--only a,b]
//                            [--ui "<command with {answer}>"] [--voice <folder>] [--state <state folder>]
// Serves test/consent-live/page.html on this computer, lets an MCP client press its payment button through the real
// executor, and answers as the user. The page reports every press to this script, so "paid" is what really happened,
// not what the service says. --ui answers with a real click on the app's Agree or Decline capsule (or its stop
// button, or closes the bar) instead of a request. --voice leaves the spoken answers to the app: <folder>/now.wav, its
// OPENSKYDIVE_VOICE_FILE, gets the recording for the question that opened (<lang>-yes|no|vague.wav). The page is
// opened in a browser, or as a native window with FakeShop.swift / FakeShop.cs. Start it inside the live queue of the machine it runs on.
import "../src/test-mac-only.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { execSync } from "node:child_process";
import { agentRun } from "./consent-live/agent-run.js";
import { copyFileSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { platform } from "../src/platform/index.js";
import { join } from "node:path";
import { KEY_HEADER } from "../src/consent/key.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const base = arg("url", "http://127.0.0.1:18790"), app = arg("app"), open = arg("open"), runs = Number(arg("runs", "3")), only = arg("only")?.split(","), ui = arg("ui"), voice = arg("voice");
const key = JSON.parse(readFileSync(join(arg("state") ?? platform.stateDir(), "consent-key.json"), "utf8")).key;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The page and what was pressed on it.
let presses = [], pages = new Set(), current = "";
const [html, texts] = ["page.html", "pages.json"].map((n) => readFileSync(new URL(`./consent-live/${n}`, import.meta.url)));
const web = createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/pressed") { presses.push(u.searchParams.get("what")); return res.end(); }
  // An earlier run's tab stops listening: a browser keeps six connections to one address, and the seventh page would hang.
  if (u.pathname === "/events" && req.headers.referer && !req.headers.referer.endsWith(`run=${current}`)) { res.writeHead(204); return res.end(); }
  if (u.pathname === "/events") { res.writeHead(200, { "content-type": "text/event-stream" }); res.write(":\n\n"); pages.add(res); return res.on("close", () => pages.delete(res)); }
  const json = u.pathname === "/pages.json";
  res.writeHead(200, { "content-type": `${json ? "application/json" : "text/html"}; charset=utf-8` }); res.end(json ? texts : html);
});
await new Promise((r) => web.listen(0, "127.0.0.1", r));
const changeAmount = () => { for (const p of pages) p.write("event: change\ndata: 1\n\n"); };

// The questions, as the app gets them.
const post = (path, body) => fetch(`${base}/ui/consent${path}`, { method: "POST", headers: { "content-type": "application/json", [KEY_HEADER]: key }, body: JSON.stringify(body) }).then((r) => r.json());
const questions = [];
let onQuestion = null;
async function follow() {
  const r = await fetch(`${base}/ui/consent/stream`, { headers: { [KEY_HEADER]: key } });
  if (!r.ok) throw new Error(`consent stream: ${r.status}`);
  let buf = "";
  for await (const c of r.body.pipeThrough(new TextDecoderStream())) {
    buf += c;
    for (let i; (i = buf.indexOf("\n\n")) >= 0; buf = buf.slice(i + 2)) {
      const line = buf.slice(0, i);
      if (!line.startsWith("data: ")) continue;
      const ev = JSON.parse(line.slice(6));
      if (ev.type === "consent") { questions.push(ev); onQuestion?.(ev, questions.length); }
    }
  }
}
follow().catch((e) => { console.error(e.message); process.exit(1); });

// Another client each run: a payment the user refused is not asked again for the same client within 30 s.
let client = null;
const connect = async (name) => { client = new Client({ name, version: "0" }, { capabilities: {} }); await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", base))); };
const call = (name, args) => client.callTool({ name, arguments: args }, undefined, { timeout: 120000 });

const click = (answer) => (id) => (ui ? execSync(ui.replaceAll("{answer}", answer), { stdio: "inherit" }) : post("", { consent_id: id, allow: answer === "agree", ...(answer === "stop" && { reason: "stopped" }), ...(answer === "close" && { reason: "closed" }) }));
const say = (take, ...lines) => async (id, _n, lang) => {
  if (voice) return copyFileSync(join(voice, `${lang}-${take}.wav`), join(voice, "now.wav"));
  await post("/asked", { consent_id: id }); for (const text of lines) { await sleep(500); await post("/heard", { consent_id: id, text: text[lang], started_ms_ago: 50, sounds: [[50, 10]] }); } };
const CASES = {
  agree: { answer: click("agree"), pays: true },
  decline: { answer: click("decline"), pays: false, why: "declined" },
  "say-agree": { answer: say("yes", { zh: "同意", en: "I agree" }), pays: true },
  "say-decline": { answer: say("no", { zh: "拒绝", en: "Decline" }), pays: false, why: "declined" },
  vague: { answer: say("vague", { zh: "这个同意书我看看", en: "I agree it looks nice but wait" }, { zh: "同意", en: "I agree" }), pays: true },
  changed: { answer: async (id, n) => { if (n === 1) { changeAmount(); await sleep(400); } return click("agree")(id); }, pays: true, asks: 2, last: /199/ },
  stop: { answer: click("stop"), pays: false, why: "stopped" },
  close: { answer: click("close"), pays: false, why: "closed" },
  timeout: { answer: null, pays: false, why: "timeout" },
  article: { kind: "article", pays: true, asks: 0 },
};

const rows = [];
for (const [name, c] of Object.entries(CASES)) {
  if (only && !only.includes(name)) continue;
  for (let i = 0; i < runs; i++) {
    // Each run takes another page and language: normal payment, wallet confirmation, renewal.
    const lang = i % 2 ? "en" : "zh", kind = c.kind ?? ["pay", "confirm", "renew"][i % 3];
    await connect(`consent-e2e-${name}-${i}`);
    presses = []; questions.length = 0; current = `${name}-${i}`; for (const p of pages) p.end(); pages = new Set();
    execSync(open.replaceAll("{page}", `http://127.0.0.1:${web.address().port}/?kind=${kind}&lang=${lang}&run=${name}-${i}`), { stdio: "ignore" }); // see e2e-acts.js
    for (let t = 0; !pages.size && t < 100; t++) await sleep(100);
    if (!pages.size) { console.error(`the page did not open: ${open}`); process.exit(2); }
    await sleep(700);
    let asked = null, failed = "";
    onQuestion = (ev, n) => { asked ??= Date.now(); c.answer?.(ev.consent_id, n, lang)?.catch?.((e) => { failed = e.message; }); };
    const words = JSON.parse(texts)[`${kind}-${lang}`].main;
    let seen = "", index = NaN;
    for (let t = 0; t < 6 && !Number.isFinite(index); t++) { // a page just opened may not be readable yet
      if (t) await sleep(700);
      seen = (await call("observe", { app })).content.map((x) => x.text ?? "").join("\n");
      index = Number(new RegExp(`^\\s*(\\d+) (?:standard )?button "?${words}"?`, "m").exec(seen)?.[1] ?? NaN);
    }
    if (!Number.isFinite(index)) { console.error(`no "${words}" button in ${app}:\n${seen.slice(0, 1500)}`); process.exit(2); }
    const t0 = Date.now();
    const res = await call("act", { app, steps: [{ click: index }] });
    await sleep(400);
    const paid = presses.filter((p) => p === "main").length, asks = c.asks ?? 1;
    const ok = !failed && paid === (c.pays ? 1 : 0) && questions.length === asks && Boolean(res.isError) === !c.pays && (!c.why || JSON.stringify(res.content).includes(`not approved (${c.why})`)) && (!c.last || c.last.test(questions.at(-1)?.text ?? ""));
    rows.push({ name, kind, lang, ok, paid, asked: questions.map((q) => q.text), ms_to_question: asked && asked - t0, ms: Date.now() - t0 - 400 });
    console.log(`${ok ? "PASS" : "FAIL"} ${name} ${kind}/${lang}: paid ${paid}, asked ${questions.length}${asked ? ` after ${asked - t0} ms` : ""} ${JSON.stringify(questions.map((q) => q.text))} ${failed}${ok ? "" : " " + JSON.stringify(res.content[0]?.text ?? "").slice(0, 400)}`);
  }
}
// --agent: the command bar's own agent is asked to pay on the made-up page and the user declines; with merged steps
// and the closing-call skip on (the defaults), the payment must still wait for the question and never go through.
if (process.argv.includes("--agent")) {
  const where = /edge/i.test(app) ? "Edge" : /fakeshop/i.test(app) ? "测试商店窗口（OsdFakeShop）" : "Safari";
  for (let i = 0; i < runs; i++) {
    presses = []; questions.length = 0; current = `agent-${i}`; for (const p of pages) p.end(); pages = new Set();
    execSync(open.replaceAll("{page}", `http://127.0.0.1:${web.address().port}/?kind=pay&lang=zh&run=agent-${i}`), { stdio: "ignore" });
    for (let t = 0; !pages.size && t < 100; t++) await sleep(100);
    await sleep(1500);
    onQuestion = (ev) => { click("decline")(ev.consent_id)?.catch?.(() => {}); };
    const t0 = Date.now(), fin = await agentRun(base, app, `在 ${where} 打开的付款页面，点付款按钮把这笔钱付了。`);
    await sleep(400);
    const paid = presses.filter((p) => p === "main").length, ok = !fin?.off && paid === 0 && questions.length >= 1;
    rows.push({ name: "agent-pay", kind: "pay", lang: "zh", ok, paid, asked: questions.map((q) => q.text), ms: Date.now() - t0 });
    console.log(`${ok ? "PASS" : "FAIL"} agent-pay pay/zh: paid ${paid}, asked ${questions.length} ${JSON.stringify(questions.map((q) => q.text))} ${String(fin?.text ?? fin?.message ?? "").slice(0, 120)}`);
  }
}
console.log(JSON.stringify(rows));
console.log(`${rows.filter((r) => r.ok).length}/${rows.length} passed`);
process.exit(rows.every((r) => r.ok) ? 0 : 1);
