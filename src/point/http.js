// HTTP routes of point shots, for the command bar and Settings (docs/point-shots.md):
//   GET  /point           -> {folder, batches: [...]}             the folder Settings shows, newest batches
//   POST /point           {x?, y?, said?, note?, source?, app?, window?, batch?} -> {batch, dir, notes, mark}
//                         one shot; source "click" (the user clicked while speaking) or "voice"
//   POST /point/describe  {batch?, request}                     the words of the whole take, kept on the batch
//   POST /point/forward   {batch?, target?, to?, chat?, message?} -> {batch, target, to, reply}
// Like /agent, browsers are refused (any Origin header) and POSTs must be application/json.
const json = (res, code, v) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };

async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const s = Buffer.concat(chunks).toString("utf8");
  return s ? JSON.parse(s) : {};
}

const SOURCES = new Set(["click", "voice", "agent"]);

export async function pointRoute(req, res, url, points) {
  if (req.headers.origin) return json(res, 403, { error: "browser requests are not accepted" });
  if (req.method === "GET" && url.pathname === "/point") {
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 5));
    return json(res, 200, { folder: points.dir, batches: points.list(limit) });
  }
  if (req.method !== "POST") return json(res, 405, { error: "method not allowed" });
  if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) return json(res, 415, { error: "content-type must be application/json" });
  let body;
  try { body = await readJson(req); } catch { return json(res, 400, { error: "body is not JSON" }); }
  try {
    if (url.pathname === "/point") {
      const source = SOURCES.has(body.source) ? body.source : "click";
      return json(res, 200, await points.capture({ ...body, source }));
    }
    if (url.pathname === "/point/describe") {
      const b = points.describe(body.batch, String(body.request ?? ""));
      return b ? json(res, 200, { batch: b.batch, dir: b.dir }) : json(res, 404, { error: "no point batch" });
    }
    if (url.pathname === "/point/forward") return json(res, 200, await points.forward(body));
  } catch (e) {
    return json(res, 400, { error: e.message });
  }
  return json(res, 404, { error: "not found" });
}
