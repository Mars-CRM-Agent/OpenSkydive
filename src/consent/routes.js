// The app's side of a payment question (docs/payment-consent.md), under /ui/consent. Every request carries the
// consent key (key.js); browsers are refused by their Origin header.
//   GET  /ui/consent/stream  SSE: {type: "consent", consent_id, run_id, text, lang, action, amount, payee, app,
//                            expires_in} and {type: "consent_closed", consent_id, allowed, reason}. The open question
//                            is sent on connect. When the app's last stream closes, the answer is no.
//                            After a spoken yes to a payment: {type: "consent_step", consent_id, step: "amount", amount,
//                            amount_text, voice, expires_in, retry}: say the amount or click Pay (step.js).
//   POST /ui/consent         {consent_id, allow}                 the two buttons, Stop and a closed bar
//   POST /ui/consent/speak   {consent_id} -> {audio, rate} | {error}   the question in the account's online voice
//   POST /ui/consent/asked   {consent_id}                        it has been played (or there is no voice)
//   POST /ui/consent/heard   {consent_id, text, started_ms_ago?, words_ms_ago?, sounds?} -> {answer: true | false | null, open}
//                            sounds: [[ms ago it began, ms ago it ended], …], when the microphone heard sound
import { KEY_HEADER, keyMatches } from "./key.js";

const json = (res, code, v) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };
const PING_MS = 15_000;

async function body(req) {
  let s = "";
  for await (const c of req) { s += c; if (s.length > 20_000) throw new Error("body too large"); }
  return s ? JSON.parse(s) : {};
}

/** gate: ConsentGate; key: the consent key; synth(text) -> {audio, rate} | {error} (tts.js). */
export async function consentRoute(req, res, url, { gate, key, synth }) {
  if (req.headers.origin) return json(res, 403, { error: "browser requests are not accepted" });
  if (!keyMatches(req.headers[KEY_HEADER], key)) return json(res, 401, { error: "only the OpenSkydive app can answer a payment question" });
  if (req.method === "GET" && url.pathname === "/ui/consent/stream") return stream(req, res, gate);
  if (req.method !== "POST") return json(res, 405, { error: "method not allowed" });
  if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) return json(res, 415, { error: "content-type must be application/json" });
  let b;
  try { b = await body(req); } catch { return json(res, 400, { error: "body is not JSON" }); }
  const id = String(b.consent_id ?? ""), gone = () => json(res, 409, { error: "this question is no longer open" });
  switch (url.pathname) {
    case "/ui/consent": {
      if (typeof b.allow !== "boolean") return json(res, 400, { error: "allow must be true or false" });
      return gate.settle(id, b.allow, b.allow ? "agreed by click" : b.reason === "stopped" || b.reason === "closed" ? b.reason : "declined") ? json(res, 200, { ok: true, allowed: b.allow }) : gone();
    }
    case "/ui/consent/speak": {
      const text = gate.current?.id === id ? gate.current.text : null;
      if (!text) return gone();
      const said = await synth(text);
      if (said?.audio) gate.played(id);
      return json(res, 200, said);
    }
    case "/ui/consent/asked": return gate.asked(id) ? json(res, 200, { ok: true }) : gone();
    case "/ui/consent/heard": return json(res, 200, gate.heard(id, String(b.text ?? ""), typeof b.started_ms_ago === "number" ? b.started_ms_ago : null, { wordsAgo: typeof b.words_ms_ago === "number" ? b.words_ms_ago : null, sounds: Array.isArray(b.sounds) ? b.sounds : null }));
    default: return json(res, 404, { error: "not found" });
  }
}

function stream(req, res, gate) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
  res.write(": consent\n\n");
  const off = gate.connect((ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`));
  const ping = setInterval(() => res.write(": ping\n\n"), PING_MS);
  res.on("close", () => { clearInterval(ping); off(); });
}
