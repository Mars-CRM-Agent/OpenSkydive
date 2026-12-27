// Local HTTP routes for OpenSkydive's consent UI (payment/action + high-risk apps) under /ui/consent.
// Every request carries the per-user consent key (key.js); browser requests (Origin header) are rejected.
import { KEY_HEADER, keyMatches } from "./key.js";
import { listGrants, revokeGrant } from "../executor/highrisk-grants.js";

const json = (res, code, v) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };
const PING_MS = 15_000;

async function body(req) {
  let s = "";
  for await (const c of req) { s += c; if (s.length > 20_000) throw new Error("body too large"); }
  return s ? JSON.parse(s) : {};
}

/** gate: ConsentGate; key: the consent key; synth(text) -> {audio, rate} | {error} (tts.js). */
export async function consentRoute(req, res, url, { gate, key, synth, grantsFile } = {}) {
  if (req.headers.origin) return json(res, 403, { error: "browser requests are not accepted" });
  if (!keyMatches(req.headers[KEY_HEADER], key)) return json(res, 401, { error: "only the OpenSkydive app can answer consent prompts" });
  if (req.method === "GET" && url.pathname === "/ui/consent/stream") return stream(req, res, gate);
  if (req.method === "GET" && url.pathname === "/ui/consent/grants") return json(res, 200, { grants: listGrants(grantsFile) });
  if (req.method !== "POST") return json(res, 405, { error: "method not allowed" });
  if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) return json(res, 415, { error: "content-type must be application/json" });
  let b;
  try { b = await body(req); } catch { return json(res, 400, { error: "body is not JSON" }); }
  const id = String(b.consent_id ?? ""), gone = () => json(res, 409, { error: "this question is no longer open" });
  switch (url.pathname) {
    case "/ui/consent": {
      if (typeof b.decision === "string") {
        if (!["once", "always", "deny"].includes(b.decision)) return json(res, 400, { error: "decision must be once, always, or deny" });
        const reason = b.decision === "deny" && (b.reason === "stopped" || b.reason === "closed") ? b.reason : null;
        return gate.settle(id, b.decision, reason, { source: "click" })
          ? json(res, 200, { ok: true, decision: b.decision, allowed: b.decision !== "deny" })
          : gone();
      }
      if (typeof b.allow !== "boolean") return json(res, 400, { error: "allow must be true or false" });
      if (gate.current?.id === id && gate.current.kind === "high_risk_app") {
        const decision = b.allow ? "once" : "deny";
        const reason = !b.allow && (b.reason === "stopped" || b.reason === "closed") ? b.reason : null;
        return gate.settle(id, decision, reason, { source: "click" })
          ? json(res, 200, { ok: true, decision, allowed: b.allow })
          : gone();
      }
      return gate.settle(id, b.allow, b.allow ? "agreed by click" : b.reason === "stopped" || b.reason === "closed" ? b.reason : "declined")
        ? json(res, 200, { ok: true, allowed: b.allow })
        : gone();
    }
    case "/ui/consent/revoke": {
      const appId = String(b.app_id ?? "").trim();
      if (!appId) return json(res, 400, { error: "app_id is required" });
      return json(res, 200, { ok: true, revoked: revokeGrant(appId, grantsFile) });
    }
    case "/ui/consent/speak": {
      const text = gate.current?.id === id && gate.current.kind !== "high_risk_app" ? gate.current.text : null;
      if (!text || !synth) return gone();
      const said = await synth(text);
      if (said?.audio) gate.played(id);
      return json(res, 200, said);
    }
    case "/ui/consent/asked": return gate.asked(id) ? json(res, 200, { ok: true }) : gone();
    case "/ui/consent/heard": {
      if (gate.current?.kind === "high_risk_app") return json(res, 403, { error: "high-risk app authorization requires a real click in OpenSkydive" });
      return json(res, 200, gate.heard(id, String(b.text ?? ""), typeof b.started_ms_ago === "number" ? b.started_ms_ago : null, { wordsAgo: typeof b.words_ms_ago === "number" ? b.words_ms_ago : null, sounds: Array.isArray(b.sounds) ? b.sounds : null }));
    }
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
