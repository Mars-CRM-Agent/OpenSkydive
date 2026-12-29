// The service's /account/* routes (docs/account.md), for the app and the CLI:
//   GET  /account                  status
//   POST /account/login            {url} to open in the default browser
//   GET  /account/callback         the browser's return from the website (no service token needed)
//   POST /account/refresh | /account/logout | /account/hosted {enabled}  (use the plan's hosted model)
//   GET  /account/plans            POST /account/checkout {plan, currency, method?} -> {url} (records checkout_open)
//   POST /account/funnel {name, props}   one purchase-funnel event from the app (telemetry/funnel.js); always {ok}
//   GET  /account/logs             files a log upload would send; POST /account/logs {note} -> {id} (signed out too)
//   GET  /account/diag-id          {id, kind: "user"|"install", install_id}: the diagnostic ID support asks for
//   GET  /account/memory           POST /account/memory {enabled}; DELETE /account/memory/<id>
//   GET  /account/skills           every skill without its text; GET /account/skills/<id> one with it (skill-index.js)
//   POST /account/skills/sync      pull the account's skills now
//   GET  /account/support-identity {app_id, user_id, token}; 401 signed out
//   POST /account/usage-log {enabled}    share the usage log (docs/usage-log.md); off deletes the queue
//   POST /account/notices/seen {id}      the app showed that notice (notices.js); answers the status
//   POST /account/delete {scope: "data"|"account", code?}   delete the OpenSkydive data or the whole account (deletion.js)
//   POST /account/delete/code            the code that confirms deleting the whole account
// A request with an Origin header is refused: only local programs (the app, the CLI) may call
// these, never a web page that guessed the port. JSON bodies only, so a page cannot post a form.

import { callbackPage } from "./page.js";
import { reportBeacon } from "./signin.js";
import { listSkills, readSkill } from "./skill-index.js";
import { deleteData, requestCode, deleteAccount } from "./deletion.js";
import { funnelRecord, methodOf } from "../telemetry/funnel.js";

// One purchase-funnel event (docs/usage-log.md) for a signed-in account; a bad one is dropped, never an error to the app.
function funnel(account, name, props) {
  if (!account.token) return;
  try { account.usage?.event(funnelRecord({ name, props })); } catch { /* not a funnel event: dropped */ }
}

const send = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

// The browser's return, before the service token check: the state it carries is the credential.
export async function accountCallback(req, res, url, account, cloud) {
  const returnTo = account.returnTarget?.(url.searchParams.get("state")) ?? "settings";
  let ok = true;
  let email = "";
  let message = "";
  let code = "";
  let beacon = null;
  try {
    const s = await account.callback(url.searchParams);
    if (cloud) await cloud.pullSkills().catch(() => {});
    email = s.email ?? "";
  } catch (e) {
    ok = false; message = e.message; code = e.code ?? "";
    beacon = reportBeacon(e, url.searchParams, { api: account.cfg?.account?.api });
  }
  res.writeHead(ok ? 200 : 400, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(callbackPage({ ok, email, message, code, beacon, acceptLanguage: req.headers["accept-language"], returnTo }));
}

export async function accountRoute(req, res, url, { account, cloud }) {
  if (req.headers.origin) return send(res, 403, { error: "origin", message: "Not available to web pages." });
  const path = url.pathname.replace(/\/+$/, "");
  const m = req.method;
  try {
    if (m !== "GET" && m !== "DELETE" && !String(req.headers["content-type"] ?? "").startsWith("application/json")) {
      return send(res, 415, { error: "json_only", message: "Send application/json." });
    }
    const body = m === "POST" ? await readJson(req) : {};
    if (path === "/account" && m === "GET") return send(res, 200, account.status());
    if (path === "/account/login" && m === "POST") return send(res, 200, { url: account.login({ returnTo: body.return_to }).url });
    if (path === "/account/refresh" && m === "POST") {
      await account.refresh();
      if (account.token) await cloud.pullSkills().catch(() => {});
      else cloud.clearSkills();
      return send(res, 200, account.status());
    }
    if (path === "/account/logout" && m === "POST") { cloud.notes = []; cloud.clearSkills(); return send(res, 200, await account.logout()); }
    if (path === "/account/skills/sync" && m === "POST") {
      const r = await cloud.pullSkills();
      return send(res, 200, { synced: r.synced, status: account.status() });
    }
    if (path === "/account/skills" && m === "GET") { cloud.need(); return send(res, 200, listSkills(cloud.playbookDir, cloud.builtinDir)); }
    if (path.startsWith("/account/skills/") && m === "GET") {
      cloud.need();
      const skill = readSkill(decodeURIComponent(path.slice(16)), cloud.playbookDir, cloud.builtinDir);
      return skill ? send(res, 200, skill) : send(res, 404, { error: "not_found", message: "No such skill." });
    }
    if (path === "/account/hosted" && m === "POST") return send(res, 200, account.setUseHosted(body.enabled));
    if (path === "/account/usage-log" && m === "POST") { account.usage?.setEnabled(body.enabled); return send(res, 200, account.status()); }
    if (path === "/account/plans" && m === "GET") return send(res, 200, await cloud.plans());
    if (path === "/account/checkout" && m === "POST") {
      const method = typeof body.method === "string" && body.method ? body.method : undefined;
      const plan = String(body.plan ?? "");
      const r = await cloud.checkout(plan, body.currency ?? "USD", method);
      const currency = String(body.currency ?? "USD").toUpperCase();
      funnel(account, "checkout_open", { plan, currency, method: methodOf(method, currency) });
      return send(res, 200, r);
    }
    if (path === "/account/funnel" && m === "POST") { funnel(account, body.name, body.props); return send(res, 200, { ok: true }); }
    if (path === "/account/diag-id" && m === "GET") return send(res, 200, cloud.diagnosticId());
    if (path === "/account/logs" && m === "GET") return send(res, 200, await cloud.preview());
    if (path === "/account/logs" && m === "POST") return send(res, 200, await cloud.uploadLogs({ note: body.note, client: body.client }));
    if (path === "/account/memory" && m === "GET") return send(res, 200, await cloud.listMemory());
    if (path === "/account/memory" && m === "POST") return send(res, 200, await cloud.setMemorySync(body.enabled));
    if (path.startsWith("/account/memory/") && m === "DELETE") return send(res, 200, await cloud.deleteMemory(decodeURIComponent(path.slice(16))));
    if (path === "/account/delete/code" && m === "POST") return send(res, 200, await requestCode(account));
    if (path === "/account/delete" && m === "POST") {
      if (body.scope === "data") return send(res, 200, await deleteData(account, cloud));
      if (body.scope === "account") return send(res, 200, await deleteAccount(account, cloud, body.code));
      return send(res, 400, { error: "invalid_scope", message: "scope must be data or account." });
    }
    if (path === "/account/notices/seen" && m === "POST") { await account.notices.seen(body.id); return send(res, 200, account.status()); }
    if (path === "/account/support-identity" && m === "GET") return send(res, 200, await cloud.supportIdentity());
    return send(res, 404, { error: "not_found" });
  } catch (e) {
    const status = e.status && e.status >= 400 ? e.status : e instanceof SyntaxError ? 400 : 502;
    return send(res, status, { error: e.code ?? "error", message: e.message });
  }
}
