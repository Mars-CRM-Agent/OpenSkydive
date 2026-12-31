// The provider operations behind both entry points: execute_action providers.* over MCP
// (src/discovery/index.js) and /providers/* for the app's Settings (src/http.js). Each write re-reads
// config.json into the running service, so a switch applies to the next click and the next task without
// a restart. Log lines name the operation and provider only; keys never reach a log or a result.
import { loadConfig } from "./config.js";
import { isCloud } from "./account/index.js";
import { Vision } from "./vision/index.js";
import { listProviders, setProvider, useProvider, removeProvider, readRoot, redact, ProviderInputError } from "./providers.js";
import { testProvider } from "./provider-test.js";

export const PROVIDER_OPS = ["list", "set", "use", "test", "remove"];

// config.json -> rt.cfg (the hosted models stay, they live in memory only) and a fresh vision provider.
export function reloadProviders(rt) {
  if (!rt.cfg?.file) return;
  const fresh = loadConfig({ ...process.env, OPENSKYDIVE_CONFIG: rt.cfg.file });
  const cloud = (rt.cfg.providers ?? []).filter((p) => isCloud(p.name));
  rt.cfg.providers = [...fresh.providers.filter((p) => !isCloud(p.name)), ...cloud];
  rt.cfg.provider = fresh.provider;
  rt.cfg.agent = fresh.agent;
  const v = rt.engine?.vision;
  if (v instanceof Vision) rt.engine.vision = new Vision(fresh.provider, { fallback: v.fallback });
}

const hostedPlanner = (rt) => { try { return rt.account?.hostedProvider?.() ?? null; } catch { return null; } };
const list = (rt) => listProviders(rt.cfg.file, { hosted: hostedPlanner(rt) });

// Switching the planner to a user-configured provider turns "Use the hosted model" off so the pick
// takes effect on both macOS and Windows (#45, #48), matching ModelCards and runs.js followPick.
function disableHostedForPlanner(rt, switched) {
  if (switched !== "both" && switched !== "planner") return;
  if (rt.account?.setUseHosted && rt.account.hostedProvider?.() != null) rt.account.setUseHosted(false);
}

// A saved provider with this input's unsaved changes, for a test before or without saving.
function testTarget(rt, input) {
  const saved = (readRoot(rt.cfg.file).providers ?? []).find((p) => p?.name === input.name);
  if (!saved && !(input.base_url && input.model)) throw new Error(input.name ? `unknown provider "${input.name}"` : "give name, or base_url and model");
  return {
    ...(saved ?? { name: input.name ?? "unsaved" }),
    ...(input.base_url && { baseUrl: input.base_url }), ...(input.model && { model: input.model }),
    ...(input.api_key && { apiKey: String(input.api_key).trim() }),
    ...(input.format && { format: input.format }), ...(input.auth && { auth: input.auth }),
  };
}

// format "auto", or a new provider without one: test both formats and keep the one that answers.
async function detect(rt, input, deps) {
  const saved = (readRoot(rt.cfg.file).providers ?? []).find((p) => p?.name === input.name);
  const auto = input.format === "auto" || (!saved && !input.format);
  if (!auto || input.test === false || !(input.base_url ?? saved?.baseUrl)) return { input: input.format === "auto" ? { ...input, format: undefined } : input, test: null };
  const test = await testProvider(testTarget(rt, { ...input, format: "auto" }), deps);
  const format = test.ok || (test.status && ![404, 405].includes(test.status)) ? test.format : "openai";
  return { input: { ...input, format, ...(test.auth && { auth: test.auth }) }, test: { ...test, detected: test.ok } };
}

/** Run one operation; resolves to a JSON-able result ({ok: false, error, code?, params?} on a refused input). */
export async function providerOp(rt, op, input = {}, { client = "app", deps = {} } = {}) {
  try {
    if (op === "list") return { ok: true, ...list(rt) };
    if (op === "test") return { ...(await testProvider(testTarget(rt, input), deps)), name: input.name ?? null };
    if (op === "set") {
      const found = await detect(rt, input, deps);
      const saved = setProvider(rt.cfg.file, { ...found.input, use: false });
      rt.log?.(`providers: ${client} set ${saved.name}${saved.added ? " (new)" : ""} key=${saved.key}`);
      let test = null;
      let switched = null;
      if (input.use) {
        test = input.test === false ? null : found.test ?? await testProvider(testTarget(rt, { name: saved.name }), deps);
        if (!test || test.ok || input.force) {
          switched = useProvider(rt.cfg.file, { name: saved.name, for: input.for ?? "both" }).switched;
          disableHostedForPlanner(rt, switched);
        }
      }
      reloadProviders(rt);
      if (switched) rt.log?.(`providers: ${client} use ${saved.name} for ${switched}`);
      const note = input.use && !switched ? "saved but not switched: the test failed (see test.error and test.hint); fix it and call providers.set again, or pass force: true" : undefined;
      test ??= found.test;
      return { ok: !input.use || !!switched, saved, ...(test && { test }), switched, ...(note && { note }), ...list(rt) };
    }
    if (op === "use") {
      const r = useProvider(rt.cfg.file, { name: input.name, for: input.for ?? "both" });
      disableHostedForPlanner(rt, r.switched);
      reloadProviders(rt);
      rt.log?.(`providers: ${client} use ${r.name} for ${r.switched}`);
      return { ok: true, switched: r.switched, ...list(rt) };
    }
    if (op === "remove") {
      removeProvider(rt.cfg.file, { name: input.name });
      reloadProviders(rt);
      rt.log?.(`providers: ${client} remove ${input.name}`);
      return { ok: true, removed: input.name, ...list(rt) };
    }
    return { ok: false, error: `unknown operation "${op}"` };
  } catch (e) {
    // A refused input also carries its code, so the app shows it in its own language (issue #442).
    const coded = e instanceof ProviderInputError && { code: e.code, params: e.params };
    return { ok: false, error: redact(e.message, input.api_key), ...coded };
  }
}

// GET /providers lists; POST /providers/<op> with a JSON body runs one operation (the app's Settings > Model).
export async function providersRoute(req, res, url, rt) {
  const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  const op = url.pathname === "/providers" ? "list" : url.pathname.slice("/providers/".length);
  if (!PROVIDER_OPS.includes(op)) return send(404, { ok: false, error: `unknown operation "${op}"` });
  if (op !== "list" && req.method !== "POST") return send(405, { ok: false, error: "use POST" });
  let input = {};
  if (req.method === "POST") {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    try { input = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}; } catch { return send(400, { ok: false, error: "body must be JSON" }); }
  }
  send(200, await providerOp(rt, op, input, { client: "app" }));
}
