// Progressive tool discovery for OpenSkydive (docs/progressive-discovery.md):
//   list_apps -> search_actions -> get_action_guide -> execute_action
// Keeps tools/list fixed-size while exposing app-specific and host capabilities on demand.
import { DOMAINS, ACTIONS } from "./catalog.js";
import { validateInput } from "./validate.js";
import { deskStatus } from "../desk.js";
import { findCanvas } from "../canvas.js";
import { decodePng } from "../executor/native/png.js";
import { planSchedule } from "../jianying/step.js";
import { callsText } from "../jianying/rebuild.js";
import { checkAppGrant, appNotAllowedResult } from "../tokens.js";
import { providerOp } from "../provider-ops.js";
import { pointOp } from "./catalog-point.js";

const BY_ID = new Map(ACTIONS.map((a) => [a.id, a]));
const BY_DOMAIN = new Map(DOMAINS.map((d) => [d.app, d]));

export const DISCOVERY_TOOL_NAMES = new Set(["list_apps", "search_actions", "get_action_guide", "execute_action"]);
export const isDiscoveryTool = (name) => DISCOVERY_TOOL_NAMES.has(name);
export const isDrawAction = (name, args) => name === "execute_action" && args?.action_id === "canvas.draw";

const DISCOVERY_OUTPUT_SCHEMA = {
  type: "object",
  required: ["ok"],
  properties: { ok: { type: "boolean" } },
};

export const DISCOVERY_TOOLS = [
  {
    name: "list_apps",
    description: "List OpenSkydive app-specific and host capability domains (e.g. excel, jianying, canvas, desk) with availability and action counts. No schemas are returned.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Optional filter by domain id, name, or keyword" },
        limit: { type: "integer", description: "Max domains per page (1-50, default 20)" },
        cursor: { type: "string", description: "Opaque nextCursor from a previous page" },
      },
    },
    outputSchema: DISCOVERY_OUTPUT_SCHEMA,
  },
  {
    name: "search_actions",
    description: "Search app-specific and host capabilities by keyword. Returns at most 5 compact summaries by default (no schemas); call get_action_guide before execute_action.",
    inputSchema: {
      type: "object", required: ["query"],
      properties: {
        query: { type: "string", description: "Nonempty keywords describing the capability (max 256 chars)" },
        app: { type: "string", description: "Optional domain id from list_apps to narrow results" },
        limit: { type: "integer", description: "Max summaries to return (1-20, default 5)" },
      },
    },
    outputSchema: DISCOVERY_OUTPUT_SCHEMA,
  },
  {
    name: "get_action_guide",
    description: "Return the full contract for one action_id: inputSchema, platform/concurrency rules, notes, and a ready-to-run execute_action example.",
    inputSchema: {
      type: "object", required: ["action_id"],
      properties: { action_id: { type: "string", description: "Exact action id from search_actions (e.g. excel.chart)" } },
    },
    outputSchema: DISCOVERY_OUTPUT_SCHEMA,
  },
  {
    name: "execute_action",
    description: "Validate input against an action's schema and execute one discovered capability through OpenSkydive's shared lanes and executor.",
    inputSchema: {
      type: "object", required: ["action_id"],
      properties: {
        action_id: { type: "string", description: "Exact action id from search_actions / get_action_guide" },
        input: { type: "object", description: "Action-specific arguments matching get_action_guide's inputSchema" },
        app: { type: "string", description: "Target app bundle id, name, or path (optional when the domain has a default app)" },
        state: { type: "string", description: "AX tree returned after UI actions: \"full\", \"none\", or \"a|b\"" },
        screenshot: { type: "boolean", description: "Include a screenshot after UI actions" },
        max_width: { type: "number", description: "Cap screenshot width in pixels" },
        timeout_ms: { type: "number", description: "Optional timeout in ms" },
      },
    },
    outputSchema: DISCOVERY_OUTPUT_SCHEMA,
  },
];

const jsonResult = (obj, isError = false, mode = "compatible", summary = null) => ({
  content: [{ type: "text", text: mode === "compact" && summary ? summary : JSON.stringify(obj, null, 1) }],
  structuredContent: obj,
  ...(isError && { isError: true }),
});
const errResult = (error, message, details) => jsonResult({ ok: false, error, message, ...(details && { details }) }, true);

function availability(action, os = process.platform) {
  if (action.platform === "all" || action.platform === os) return { available: true };
  return { available: false, reason: `requires ${action.platform} (current platform: ${os})` };
}

function parseLimit(raw, fallback, max) {
  if (raw === undefined) return fallback;
  if (!Number.isInteger(raw) || raw < 1 || raw > max) return null;
  return raw;
}

export function listApps(args = {}, { platform = process.platform } = {}) {
  const limit = parseLimit(args.limit, 20, 50);
  if (limit === null) return errResult("invalid_input", "limit must be an integer between 1 and 50");
  let offset = 0;
  if (args.cursor != null && args.cursor !== "") {
    if (typeof args.cursor !== "string" || !/^\d+$/.test(args.cursor)) return errResult("invalid_input", "invalid cursor");
    offset = Number(args.cursor);
  }
  const q = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
  const filtered = DOMAINS.filter((d) => {
    if (!q) return true;
    const hay = [d.app, d.name, d.description, ...(d.aliases ?? [])].join(" ").toLowerCase();
    return hay.includes(q);
  }).map((d) => {
    const acts = ACTIONS.filter((a) => a.app === d.app);
    const avail = acts.filter((a) => availability(a, platform).available).length;
    return {
      app: d.app, name: d.name, description: d.description,
      available: avail > 0, actionCount: acts.length,
      ...(avail === 0 && { reason: `requires macOS (current platform: ${platform})` }),
    };
  });
  const page = filtered.slice(offset, offset + limit);
  const nextCursor = offset + limit < filtered.length ? String(offset + limit) : null;
  return jsonResult({ ok: true, data: page, nextCursor });
}

function scoreAction(action, domain, query, tokens) {
  const id = action.id.toLowerCase();
  const app = action.app.toLowerCase();
  const desc = action.description.toLowerCase();
  const kws = [...(action.keywords ?? []), ...(domain?.aliases ?? []), domain?.name ?? ""].join(" ").toLowerCase();
  if (id === query) return 200;
  let score = 0;
  if (id.includes(query)) score += 60;
  if (kws.includes(query)) score += 30;
  if (desc.includes(query)) score += 20;
  for (const t of tokens) {
    if (id.includes(t)) score += 25;
    if (app === t) score += 20;
    if (kws.includes(t)) score += 15;
    if (desc.includes(t)) score += 10;
  }
  return score;
}

export function searchActions(args = {}, { platform = process.platform } = {}) {
  const raw = typeof args.query === "string" ? args.query.trim() : "";
  if (!raw || raw.length > 256) return errResult("invalid_input", "query must be a nonempty string up to 256 characters");
  const limit = parseLimit(args.limit, 5, 20);
  if (limit === null) return errResult("invalid_input", "limit must be an integer between 1 and 20");
  const appFilter = typeof args.app === "string" && args.app.trim() ? args.app.trim().toLowerCase() : null;
  if (appFilter && !BY_DOMAIN.has(appFilter)) return errResult("invalid_input", `unknown app domain "${appFilter}"; call list_apps first`);
  const q = raw.toLowerCase();
  const tokens = [...new Set(q.split(/[\s.,:/_-]+/).filter(Boolean))];
  const scored = [];
  for (const action of ACTIONS) {
    if (appFilter && action.app !== appFilter) continue;
    const s = scoreAction(action, BY_DOMAIN.get(action.app), q, tokens);
    if (s > 0) scored.push({ action, score: s });
  }
  scored.sort((a, b) => b.score - a.score || a.action.id.localeCompare(b.action.id));
  const data = scored.slice(0, limit).map(({ action }) => ({
    id: action.id, app: action.app, description: action.description, ...availability(action, platform),
  }));
  return jsonResult({ ok: true, data });
}

export function getActionGuide(args = {}, { platform = process.platform } = {}) {
  const id = typeof args.action_id === "string" ? args.action_id.trim() : "";
  const action = BY_ID.get(id);
  if (!action) return errResult("unknown_action", `unknown action_id "${id}"; call search_actions to discover valid ids`);
  const notes = typeof action.notes === "function" ? action.notes() : action.notes;
  return jsonResult({
    ok: true,
    data: {
      id: action.id, app: action.app, description: action.description, ...availability(action, platform),
      platform: action.platform, concurrency: action.concurrency,
      requiresApp: !!action.requiresApp, ...(action.defaultApp && { defaultApp: action.defaultApp }),
      inputSchema: action.inputSchema, notes, example: action.example,
    },
  });
}

export async function executeAction(rt, args = {}, client = "unknown", hooks = {}, { platform = process.platform } = {}) {
  const id = typeof args.action_id === "string" ? args.action_id.trim() : "";
  const action = BY_ID.get(id);
  if (!action) return errResult("unknown_action", `unknown action_id "${id}"; call search_actions to discover valid ids`);
  const avail = availability(action, platform);
  if (!avail.available) return errResult("action_unavailable", `${action.id} is not available: ${avail.reason}`);
  const input = args.input === undefined ? {} : args.input;
  const errors = validateInput(input, action.inputSchema);
  if (action.validateExtra && errors.length === 0) errors.push(...action.validateExtra(input));
  const targetApp = typeof args.app === "string" && args.app.trim() ? args.app.trim() : (action.defaultApp ?? null);
  if (action.requiresApp && !targetApp) errors.push("app: required for this action");
  if (errors.length) return errResult("invalid_input", `invalid input for ${action.id}: ${errors.join("; ")}`, errors);

  if (action.kind === "desk_status") {
    const mode = rt.cfg?.mcpOutputMode ?? "compatible";
    return jsonResult({ ok: true, action_id: action.id, desk: deskStatus(rt.deskDir), lanes: rt.lanes.detail() }, false, mode, "desk.status ok; full result is in structuredContent.");
  }
  if (action.kind === "providers") {
    // A client limited to some apps must not redirect where screenshots go (docs/client-tokens.md).
    if (hooks.grant && action.write) return errResult("token_scope_denied", `${action.id} needs a full-access client; this token is limited to some apps`);
    const r = await providerOp(rt, action.op, input, { client });
    return jsonResult({ action_id: action.id, ...r }, r.ok === false && !!r.error);
  }
  if (action.kind === "point") {
    // A client limited to some apps sees only those apps; a point shot is the whole display.
    if (hooks.grant) return errResult("token_scope_denied", `${action.id} needs a full-access client; this token is limited to some apps`);
    try {
      const r = await pointOp(rt.points, action.op, input);
      const mode = rt.cfg?.mcpOutputMode ?? "compatible";
      return jsonResult({ action_id: action.id, ...r }, false, mode, `${action.id} ok; full result is in structuredContent.`);
    } catch (e) {
      return errResult("execution_failed", e.message);
    }
  }
  if (action.kind === "jianying_plan") {
    try {
      const mode = rt.cfg?.mcpOutputMode ?? "compatible";
      const schedule = planSchedule(input);
      const text = callsText(schedule, { app: targetApp ?? "com.lemon.lvpro", cursors: input.cursors ?? 4 });
      return jsonResult({ ok: true, action_id: action.id, plan: text }, false, mode, "jianying.plan ok; full result is in structuredContent.");
    } catch (e) {
      return errResult("invalid_input", e.message);
    }
  }
  if (action.kind === "canvas_detect") {
    if (hooks.grant) {
      const check = await checkAppGrant(hooks.grant, targetApp, rt.grantDeps);
      if (!check.allowed) return appNotAllowedResult(check);
    }
    rt.widths ??= new Map();
    const mw = args.max_width ?? input.max_width ?? rt.widths.get(targetApp);
    if (args.max_width ?? input.max_width) rt.widths.set(targetApp, args.max_width ?? input.max_width);
    const label = `${client} execute_action ${action.id} ${targetApp}`;
    try {
      const data = await rt.run(async () => {
        const buf = await rt.engine.x.frame(targetApp, mw ? { maxWidth: mw } : undefined);
        const img = decodePng(buf);
        return { frame: { width: img.width, height: img.height }, canvas: findCanvas(img) };
      }, { app: targetApp, label, signal: hooks.queued ?? hooks.signal ?? null });
      const mode = rt.cfg?.mcpOutputMode ?? "compatible";
      return jsonResult({ ok: true, action_id: action.id, app: targetApp, ...data }, false, mode, `canvas.detect on ${targetApp} ok; full result is in structuredContent.`);
    } catch (e) {
      return errResult("execution_failed", e.message);
    }
  }

  const defaults = action.defaultOptions ?? {};
  const actArgs = {
    app: targetApp,
    steps: [action.toStep(input)],
    state: args.state ?? defaults.state ?? "none",
    ...(args.screenshot !== undefined ? { screenshot: args.screenshot } : defaults.screenshot !== undefined ? { screenshot: defaults.screenshot } : {}),
    ...(args.max_width !== undefined && { max_width: args.max_width }),
    ...(args.timeout_ms !== undefined && { timeout_ms: args.timeout_ms }),
  };
  return rt.call("act", actArgs, client, hooks);
}

export async function callDiscoveryTool(rt, name, args, client, hooks, opts) {
  if (name === "list_apps") return listApps(args, opts);
  if (name === "search_actions") return searchActions(args, opts);
  if (name === "get_action_guide") return getActionGuide(args, opts);
  return executeAction(rt, args, client, hooks, opts);
}
