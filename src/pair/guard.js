// Common rules of the paired-app interfaces (docs/clients/pairing.md, contract §0): no browser (any Origin header
// is refused), a Host of 127.0.0.1:<port> or localhost:<port> only (DNS rebinding), JSON bodies only, and errors as
// {error, message}. Paired tokens carry a prefix of their own, so the existing per-client tokens (osd_tok_) and
// token-less local calls never reach this code.
export const PAIR_PREFIX = "osd_pair_";

export class ApiError extends Error {
  constructor(status, code, message, extra = {}) { super(message); Object.assign(this, { status, code, extra }); }
}

export function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

export const fail = (res, e) => send(res, e.status ?? 500, { error: e.code ?? "internal", message: e.message, ...e.extra });

/** Throws origin_forbidden / host_forbidden unless the request comes from a local program to this port. */
export function checkSource(req, port) {
  if (req.headers.origin !== undefined) throw new ApiError(403, "origin_forbidden", "Requests from web pages are not accepted");
  const host = String(req.headers.host ?? "").toLowerCase();
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) throw new ApiError(403, "host_forbidden", `Host must be 127.0.0.1:${port} or localhost:${port}`);
}

const MAX_BODY = 64 * 1024;

export async function readJson(req) {
  if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) throw new ApiError(415, "invalid_body", "Content-Type must be application/json");
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new ApiError(413, "invalid_body", "Body too large");
    chunks.push(c);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  try {
    const v = text ? JSON.parse(text) : {};
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("not an object");
    return v;
  } catch { throw new ApiError(400, "invalid_body", "Body is not a JSON object"); }
}

/** The bearer secret of the request when it is a paired token, "" when there is no Authorization header, else null. */
export function pairSecret(req) {
  const h = req.headers.authorization;
  if (h === undefined || h === "") return "";
  const m = /^Bearer\s+(\S+)$/i.exec(String(h).trim());
  return m && m[1].startsWith(PAIR_PREFIX) ? m[1] : null;
}
