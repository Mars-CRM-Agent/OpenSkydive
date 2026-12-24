// Local HTTP routes for OpenSkydive's consent UI and permanent high-risk grant management under /ui/consent.
// Every request must carry the per-user consent key (key.js); browser requests (Origin header) are rejected.
//   GET  /ui/consent/stream   SSE stream of consent prompts and close events
//   GET  /ui/consent/grants   List permanently allowed high-risk apps
//   POST /ui/consent          { consent_id, decision: "once"|"always"|"deny", reason? }
//   POST /ui/consent/revoke   { app_id } -> revokes permanent grant
//   POST /ui/consent/heard    403 for high-risk app prompts (clicks only, never voice)
import { KEY_HEADER, keyMatches } from "./key.js";
import { listGrants, revokeGrant } from "../executor/highrisk-grants.js";

const json = (res, code, v) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };
const PING_MS = 15_000;

async function readBody(req) {
  let s = "";
  for await (const c of req) {
    s += c;
    if (s.length > 20_000) throw new Error("body too large");
  }
  return s ? JSON.parse(s) : {};
}

export async function consentRoute(req, res, url, { gate, key, grantsFile } = {}) {
  if (req.headers.origin) return json(res, 403, { error: "browser requests are not accepted" });
  if (!keyMatches(req.headers[KEY_HEADER], key)) return json(res, 401, { error: "only the OpenSkydive app can answer consent prompts" });
  if (req.method === "GET" && url.pathname === "/ui/consent/stream") return stream(req, res, gate);
  if (req.method === "GET" && url.pathname === "/ui/consent/grants") return json(res, 200, { grants: listGrants(grantsFile) });
  if (req.method !== "POST") return json(res, 405, { error: "method not allowed" });
  if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) return json(res, 415, { error: "content-type must be application/json" });
  let b;
  try { b = await readBody(req); } catch { return json(res, 400, { error: "body is not JSON" }); }

  switch (url.pathname) {
    case "/ui/consent": {
      const id = String(b.consent_id ?? "");
      const decision = typeof b.decision === "string" ? b.decision
        : typeof b.allow === "boolean" ? (b.allow ? "once" : "deny") : null;
      if (!decision || !["once", "always", "deny"].includes(decision)) {
        return json(res, 400, { error: "decision must be once, always, or deny" });
      }
      const reason = decision === "deny" && (b.reason === "stopped" || b.reason === "closed") ? b.reason : null;
      const ok = gate.settle(id, decision, reason, { source: "click" });
      return ok ? json(res, 200, { ok: true, decision, allowed: decision !== "deny" }) : json(res, 409, { error: "this question is no longer open" });
    }
    case "/ui/consent/revoke": {
      const appId = String(b.app_id ?? "").trim();
      if (!appId) return json(res, 400, { error: "app_id is required" });
      return json(res, 200, { ok: true, revoked: revokeGrant(appId, grantsFile) });
    }
    case "/ui/consent/heard":
      return json(res, 403, { error: "high-risk app authorization requires a real click in OpenSkydive" });
    default:
      return json(res, 404, { error: "not found" });
  }
}

function stream(req, res, gate) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
  res.write(": consent\n\n");
  const off = gate.connect((ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`));
  const ping = setInterval(() => res.write(": ping\n\n"), PING_MS);
  res.on("close", () => { clearInterval(ping); off(); });
}
