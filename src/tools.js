// MCP surface shared by the stdio entry and the HTTP app: `observe` and `act`.
// One Runtime serves every connected agent. Requests on different apps run at the same time when
// the executor allows it (lanes.js), and so do pointer-only plans on one app (two agents dragging
// in one window), so several agents and their cursors work side by side. A request that types,
// presses keys or names AX element indices has its app to itself. A foreground request (draw with
// the real mouse, an app brought to the front) runs alone, and also holds the host-wide desk
// (desk.js) against other processes. Each request ends by dropping that app's bindings, so no
// capture stream outlives a request.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { setProviderSource } from "./relay/chain.js";
import { ListToolsRequestSchema, CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "./config.js";
import { createExecutor } from "./executor/native/backend.js";
import { bindScope } from "./executor/native/bind.js";
import { Vision } from "./vision/index.js";
import { Engine } from "./engine.js";
import { describeScreen } from "./agent/screen.js";
import { AppInventory } from "./apps/inventory.js"; import { screenPicture } from "./apps/screen-picture.js";
import { imageSize } from "./vision/grounding.js";
import { agentName, resolveStep } from "./step.js";
import { observeApp } from "./screentext.js";
import { Lanes } from "./lanes.js";
import { holdDesk } from "./desk.js";
import { SHEET_STEPS } from "./sheetwrite.js";
import { needsFront } from "./keyguard.js";
import { OBSERVE_OUTPUT_SCHEMA, ACT_OUTPUT_SCHEMA, formatObserveResult, formatActResult, formatErrorResult } from "./mcp-output.js";
import { checkAppGrant, appNotAllowedResult } from "./tokens.js";
import { mcpBrowserRefusal } from "./executor/mcp-browser.js";
import { DISCOVERY_TOOLS, isDiscoveryTool, callDiscoveryTool } from "./discovery/index.js";
import { Points } from "./point/index.js";
import { pointConfig } from "./point/config.js";
import { ConsentGate, consentScope, withConsentScope } from "./consent/index.js";
import { addGrant, hasGrant } from "./executor/highrisk-grants.js";
import { VERSION } from "./version.js";

export { VERSION };

const COND = {
  type: "object",
  description: "One of {ax_contains: text} | {ax_absent: text} | {screen_changed: true} | {vision: yes/no question}",
  properties: { ax_contains: { type: "string" }, ax_absent: { type: "string" }, screen_changed: { type: "boolean" }, vision: { type: "string" } },
};
const APP = { type: "string", description: "Bundle id, app name or .app path" };
const MAX_WIDTH = { type: "number", description: "Cap the screenshot's width in pixels (e.g. 1280): a smaller image returns faster and costs the model fewer tokens; click coordinates are then in that image's pixels" };
const STATE = { type: "string", description: "AX tree returned after the plan: \"full\" (default), \"none\", or \"a|b\" for only the lines containing a or b" };

export const TOOLS = [
  {
    name: "observe",
    description: "Return an app's full accessibility tree (element indices usable by act), optionally with a screenshot. " +
      "When the tree has no content (WeChat, canvases, games) it adds the window's text, recognized on the Mac, " +
      "with each line's pixel for act {click: [x, y]}; ocr forces it on or off. A hidden app or closed main window is " +
      "reopened in the background. Background only: focus and pointer never move. Guide: GET /guides/observe/agent.md (index: GET /guides).",
    inputSchema: { type: "object", required: ["app"], properties: { app: APP, screenshot: { type: "boolean" }, ocr: { type: "boolean" }, max_width: MAX_WIDTH } },
    outputSchema: OBSERVE_OUTPUT_SCHEMA,
  },
  {
    name: "act",
    description: "Run a whole UI plan in one call, in the background (except draw and WeChat input). steps run in order; each is one of " +
      "{click: index | [x, y], hold_ms?, modifiers?, option?} (option: with the index of a pop-up or menu button, the title of the menu item to choose; a click on one without option answers its menu's items; index: the number that starts the element's line in observe's tree, e.g. 34 for \"34 button One, ID: num1Button\"; its exact ID or name is looked up too. hold_ms: how long the button stays down, default 22; modifiers: ['cmd'|'shift'|'alt'|'ctrl'] held during the press. Coordinate clicks and drags in Device Hub (a streamed physical iPhone) carry cmd unless modifiers is given; [] sends a plain click), {type: text, to?} (to: in a chat app, the chat a message is for), {fill_password: {site}}, {key: xdotool key}, {scroll: {target, direction, pages}}, " +
      "{drag: {from: [x, y], to: [x, y]}, modifiers?}, {strokes: [[[x, y], ...], ...]} (polylines; background drags do not draw on PencilKit canvases such as Notes Markup), " +
      "{draw: [[[x, y], ...], ...]} (polylines drawn with the real mouse, which does draw on PencilKit canvases: the app comes to the front while drawing, then the pointer and the previous front app come back; only when the user asked to draw), " +
      "{locate_click: description} (the configured vision model finds and clicks it; verify with a wait), " +
      "{shift: {target, by, px_per_unit | pt_per_unit, readout?, toggle?, axis?, tolerance?}} (move the element whose AX text is target by `by` units, e.g. a timeline clip by seconds, " +
      "in a closed loop: drag, read where it went, correct; readout is the AX text of a timecode that changes with the move and is then the truth; toggle is the AX text of a switch clicked before and after, e.g. snapping; " +
      "px_per_unit is in the last screenshot's pixels; the measured scale is kept for the next shift of that element), " +
      "{quit: true} (macOS: quits the app as its Quit menu command does, so a browser closes with all its tabs; a background app ignores cmd+w, and a cmd+q key step runs as quit; the app is then not started again by a read for a while), " +
      "or {wait: condition, timeout_ms?}. `until` is a final condition; waits poll locally. " +
      "App-specific and host capabilities (Excel sheets/charts/notes/icons/pixel fill, Jianying Pro timeline ops, canvas detection/drawing, desk status) are discovered on demand via list_apps, search_actions, get_action_guide, and execute_action (legacy Excel and jianying act steps remain supported). " +
      "static_layout: true grounds consecutive locate_click steps in parallel on one frame. " +
      "WeChat logs the account out after background input, so a WeChat plan runs in the foreground: WeChat comes to the front, then the previous front app, the pointer and the clipboard come back. " +
      "It takes only {click: [x, y]}, {locate_click}, {type} (pasted, so Chinese works), {key} and {wait}; any other step refuses the whole plan. Send only what the user asked to send, to the chat they named: give window (that chat's own window title, from observe) so the keys go there, or check the chat title on a screenshot first. " +
      "Returns per-step timings and ActionResult fields (effect: confirmed|partial|unverifiable|suspected_noop|refused, optional route, evidence, hint), a plan-level effect, the AX tree after the plan (see state), and a screenshot when asked or on failure. " +
      "Guides: GET /guides/act/agent.md (also /guides/jianying/agent.md, /guides/sheet/agent.md, /guides/draw/agent.md, /guides/shift/agent.md; index: GET /guides).",
    inputSchema: {
      type: "object", required: ["app", "steps"],
      properties: {
        app: APP, steps: { type: "array", items: { type: "object" } }, until: COND,
        window: { type: "string", description: "WeChat only: the exact title of the window to send to (observe lists them). A chat opened as its own window is titled with the chat's name, so this aims text and keys at that chat even when WeChat blocks screenshots; such a plan takes only type, key and wait" },
        timeout_ms: { type: "number" }, screenshot: { type: "boolean" }, static_layout: { type: "boolean" }, state: STATE, max_width: MAX_WIDTH,
        capture_id: { type: "string", description: "Optional capture_id from observe; indexed steps (or \"<capture_id>:<index>\" tokens) fail fast if a newer snapshot replaced it" },
      },
    },
    outputSchema: ACT_OUTPUT_SCHEMA,
  },
  ...DISCOVERY_TOOLS,
];

export class Runtime {
  // deps (tests): {executor, vision, log} replace the configured ones. deps.desk: "front" (the app
  // service: foreground requests hold the host-wide desk), "all" (a stand-alone stdio Runtime: every
  // request runs alone and holds the desk) or unset (tests); deps.deskDir moves the desk.
  constructor(cfg = loadConfig(), deps = {}) {
    this.cfg = cfg;
    setProviderSource(() => this.cfg.providers); // provider fallbacks resolve by name (src/relay/chain.js)
    if (!deps.log) mkdirSync(cfg.logDir, { recursive: true });
    this.log = deps.log ?? ((m) => appendFileSync(join(cfg.logDir, "openskydive.log"), `${new Date().toISOString()} ${process.pid} ${m}\n`));
    this.consent = deps.consent ?? new ConsentGate({ log: this.log, grant: addGrant, hasGrant }); // payment & high-risk consent (consent/)
    this.executor = deps.executor ?? createExecutor(cfg.executor, this.log, undefined, this.consent);
    this.engine = new Engine(this.executor, deps.vision ?? new Vision(cfg.provider), { pollMs: cfg.pollMs, consent: this.consent });
    // The windows on screen, named to the built-in planner when a run starts (agent/screen.js); tests with a fake executor get none.
    this.screen = deps.executor ? deps.screen ?? null : () => describeScreen({ client: this.executor?.client });
    // The apps this computer has (apps/inventory.js), for the runs a user starts; none in unit tests unless given.
    this.apps = deps.apps ?? (deps.executor || process.env.NODE_TEST_CONTEXT ? null : new AppInventory({ log: this.log }));
    this.picture = deps.picture ?? (deps.executor || process.env.NODE_TEST_CONTEXT ? null : screenPicture(this.executor)); // the main screen, for a task the user speaks (apps/screen-picture.js)
    this.judge = !deps.executor; // the planner's answers get a verdict (agent/verify.js); scripted test brains have none to give
    this.lanes = new Lanes();
    this.desk = deps.desk ?? null;
    this.deskDir = deps.deskDir;
    this.keying = Promise.resolve(); // lane keys resolve in arrival order, so lanes keep that order
    this.owners = new Map(); // app key -> {owner, label} of the request that last read or changed it
    this.latest = new Map(); // app -> newest AX text, for naming element targets in MCP step events
    this.onStep = null; // optional sink wired by RunManager to publish direct MCP steps to /events
    this.grantDeps = deps.grantDeps; // optional overrides for checkAppGrant (tests)
  }

  // Point shots (src/point/), made on first use; tests pass deps.points.
  get points() {
    this._points ??= new Points(this.cfg.point ?? pointConfig(), { vision: this.engine?.vision ?? null, log: this.log });
    return this._points;
  }
  set points(p) { this._points = p; }

  // Run one request in its app's lane and drop that app's bindings afterwards. Without an app,
  // with exclusive (a foreground action), or on an executor whose calls cannot overlap
  // (executor.concurrent unset), it runs alone. The built-in agent passes reset: false for the tool
  // calls inside one model turn and ends the turn with endTurn(apps). label names the request in
  // /health; signal (its client's) drops it while it still waits; owner (the agent session) with
  // indexed (the plan clicks AX element indices) refuses indices another agent's read renumbered.
  async run(fn, { reset = true, app = null, exclusive = false, shared = false, label = null, signal = null, owner = null, scope = owner, indexed = false } = {}) {
    const appKey = app && (this.executor.concurrent || owner) ? await this.appKey(app) : null;
    const key = exclusive || this.desk === "all" || !this.executor.concurrent ? null : appKey;
    // The desk comes before the lanes: while another process holds the front, this process's
    // background requests keep running; the lanes then wait only for this process's own work.
    const desk = this.desk === "all" || (this.desk === "front" && exclusive) ? await holdDesk(label ?? "openskydive request", { dir: this.deskDir, signal }) : null;
    if (desk?.behind) this.log(`desk: ${label} waited ${desk.waitedMs} ms behind ${desk.behind}`);
    try {
      return await this.lanes.run(key, async ({ waitedMs }) => {
        if (waitedMs > 1000) this.log(`queue: ${label ?? app ?? "request"} waited ${waitedMs} ms for its lane`);
        const prev = indexed && owner && appKey ? this.owners.get(appKey) : null;
        if (prev && prev.owner !== owner) throw renumbered(app, prev);
        try { return await bindScope.run(scope, fn); } finally { // scope: the run window bindings belong to (native/bind.js)
          if (owner && appKey) this.owners.set(appKey, { owner, label });
          if (reset) await this.executor.reset(...(key === null ? [] : [app]));
        }
      }, { shared, label, signal });
    } finally { desk?.release(); }
  }

  // The key of an app: its process when the executor knows it, so a name, a bundle id and a path of
  // one app share a lane. Keys resolve in arrival order, so lanes keep that order.
  appKey(app) {
    const k = this.keying.then(() => (this.executor.laneKey ? this.executor.laneKey(app) : String(app).toLowerCase()));
    this.keying = k.catch(() => {});
    return k.catch(() => String(app).toLowerCase());
  }

  // End of a built-in agent turn: one reset per app it touched, each in that app's lane.
  async endTurn(apps) {
    if (!this.executor.concurrent) return this.run(async () => {});
    const list = [...new Set(apps.filter(Boolean))];
    await Promise.all(list.map((app) => this.run(async () => {}, { app })));
  }

  // A screenshot keeps the max_width last asked for its app until another one is given, so a later
  // screenshot (an act's, or one taken when a step fails) never changes the coordinate space a model
  // is designing in: a drawing planned on a 1000 px screenshot was once mapped onto a 2034 px frame.
  keepWidth(name, args) {
    if ((name !== "observe" && name !== "act") || !args?.app) return args;
    this.widths ??= new Map();
    if (args.max_width) { this.widths.set(args.app, args.max_width); return args; }
    const w = this.widths.get(args.app);
    return w ? { ...args, max_width: w } : args;
  }

  // hooks ({signal, onStep}) reach the plan engine: delegated runs (agent/delegate.js) use them
  // to interrupt an act and to show its steps on the HUD.
  // hooks.owner (default the client's name) is the agent session that owns element indices it read;
  // hooks.queued (the MCP request's signal) drops the call while it waits for its lane.
  async call(name, args = {}, client = "unknown", { owner, queued = null, grant = null, scope, ...hooks } = {}) {
    const t0 = Date.now();
    if (isDiscoveryTool(name)) {
      const result = await callDiscoveryTool(this, name, args, client, { owner, queued, grant, ...hooks });
      this.log(`${client} ${name} ${args?.action_id ?? args?.app ?? args?.query ?? ""} ok=${!result.isError} ${Date.now() - t0}ms`.trim());
      return result;
    }
    // Per-client token grant check runs before lane acquisition, desk locks or executor calls.
    if (grant && (name === "observe" || name === "act")) {
      const check = await checkAppGrant(grant, args?.app, this.grantDeps);
      if (!check.allowed) {
        this.log(`${client} ${name} ${args?.app} denied=${check.code} token=${grant.id}`);
        this.usage?.action({ tool: name, app: args?.app, steps: args?.steps, ok: false, error: check.message, at: t0, ms: Date.now() - t0, client });
        return appNotAllowedResult(check);
      }
    }
    // External MCP clients act in a browser only after the user's one-time grant (executor/mcp-browser.js).
    const noBrowser = name === "act" ? mcpBrowserRefusal(client, args?.app) : null;
    if (noBrowser) { this.log(`${client} act ${args?.app} denied=${noBrowser.code}`); return appNotAllowedResult(noBrowser); }
    args = this.keepWidth(name, args);
    const lane = laneOf(name, args);
    const label = `${client} ${name}${lane.app ? ` ${lane.app}` : ""}${lane.exclusive ? " (foreground)" : ""}`;
    const who = owner ?? `client:${client}`;
    // The usage log (docs/usage-log.md) gets kinds and codes only; record.js drops every text.
    const used = (o) => this.usage?.action({ tool: name, app: args?.app, steps: args?.steps, ...o, at: t0, ms: Date.now() - t0, client });
    try {
      const mode = this.cfg.mcpOutputMode ?? "compatible";
      const result = await this.run(async () => {
        if (name === "observe") {
          const { ax, text, png, capture_id } = await observeApp(this.engine.x, args);
          if (args.app && ax) this.latest.set(args.app, ax);
          used({ ok: true });
          const extras = png ? [sizeNote(png), image(png)] : [];
          return formatObserveResult({ app: args.app, text, png, shot: png ? imageSize(png) : null, capture_id, mode, extras });
        }
        if (name === "act") {
          const effective = hooks.onStep || !this.onStep ? hooks : {
            ...hooks,
            onStep: async (s) => {
              const ev = await resolveStep(this.engine.x, this.latest.get(s.app), s);
              this.onStep({ ...ev, source: "mcp", agent: agentName(client), agent_id: `mcp:${client}`, t: Date.now() });
            },
          };
          // Carry run scope (payment + high-risk once grants) or create a per-call scope for direct MCP clients.
          const cur = consentScope();
          const scopeObj = cur.run ? cur : { client: agentName(client), signal: hooks.signal ?? queued, once: cur.once ?? new Set() };
          const { image: img, ...rest } = await withConsentScope(scopeObj, () => this.engine.plan(args, effective));
          used({ ok: rest.ok, failed: rest.failed });
          if (args.app && rest.state && (!args.state || args.state === "full")) this.latest.set(args.app, rest.state);
          const shift = rest.ok && args.steps?.findLast?.((s) => s && "shift" in s);
          if (shift) this.lastShift = { app: args.app, step: shift, at: Date.now(), client };
          const extras = img ? [sizeNote(img), image(img)] : [];
          return formatActResult({ app: args.app, rest, mode, extras });
        }
        throw new Error(`unknown tool ${name}`);
      }, { ...lane, label, signal: queued, owner: who, scope: scope ?? who });
      this.log(`${client} ${name} ${args.app} ok=${!result.isError} ${Date.now() - t0}ms owner=${who.slice(0, 20)}`);
      return result;
    } catch (e) {
      this.log(`${client} ${name} error ${e.message}`);
      used({ ok: false, error: e.message });
      return formatErrorResult({ name, app: args?.app, error: e });
    }
  }

  // A fresh MCP Server bound to this runtime (one per stdio process or HTTP request).
  // `clientHint` carries the HTTP client name recovered from mcp-session-id, header or User-Agent;
  // `owner` the MCP session, so two tabs of one client keep their own element indices apart.
  server(clientHint, owner, grant = null) {
    const s = new Server({ name: "openskydive", version: VERSION }, { capabilities: { tools: {} } });
    s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
    s.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
      const client = s.getClientVersion()?.name ?? clientHint ?? "unknown";
      return this.call(req.params.name, req.params.arguments, client, { owner: owner ?? undefined, queued: extra?.signal ?? null, grant });
    });
    return s;
  }
}

// The lane of one observe or act: its app; alone on the whole desktop when a step draws with the
// real mouse or the plan drives WeChat in the foreground (keyguard.js); shared with other plans on the app when every step is pointer-only (coordinates,
// drags, vision clicks, shifts by AX text, waits). Typing and keys go to the app's focused
// element, and element indices change with any AX dump of the app, so those plans run alone on it
// (indexed: the indices must come from this agent's own last read of the app). A single-screen app
// (Device Hub streams one physical iPhone) is never shared: every tap changes the one screen the
// other agent's plan was made for, so its plans run whole, one after another.
export function laneOf(name, args = {}) {
  const steps = name === "act" && Array.isArray(args.steps) ? args.steps.filter((s) => s && typeof s === "object") : [];
  const exclusive = steps.some((s) => "draw" in s) || needsFront(args.app, steps);
  const shared = name === "act" && !exclusive && steps.length > 0 && steps.every(pointerOnly) && !singleScreen(args.app);
  const indexed = steps.some((s) => ("click" in s && !Array.isArray(s.click)) || ("scroll" in s && !Array.isArray(s.scroll?.target)));
  return { app: typeof args.app === "string" && args.app ? args.app : null, exclusive, shared, indexed };
}

const SINGLE_SCREEN = ["com.apple.dt.devices", "device hub", "devicehub"];
export function singleScreen(app) {
  const s = String(app ?? "").trim().toLowerCase();
  const base = (s.split("/").filter(Boolean).pop() ?? "").replace(/\.app$/, "");
  return SINGLE_SCREEN.includes(s) || SINGLE_SCREEN.includes(base);
}

function pointerOnly(s) {
  if ("click" in s) return Array.isArray(s.click);
  if ("scroll" in s) return Array.isArray(s.scroll?.target);
  // Excel content steps: each Excel call is atomic and needs no focus, so agents writing one sheet interleave.
  return ["drag", "strokes", "locate_click", "shift", "wait", "jianying", ...SHEET_STEPS].some((k) => k in s);
}

// The pixel size of a screenshot, stated beside it: click, drag and draw coordinates are read in
// the space of the app's last screenshot, and a model cannot always tell an image's size.
function sizeNote(buf) {
  const s = imageSize(buf);
  return { type: "text", text: s ? `Screenshot: ${s.width}x${s.height} px. Coordinates (click, drag, draw) are pixels of this image.` : "Screenshot attached." };
}

// Another agent read or changed the app since this one did: its element indices may point elsewhere now.
function renumbered(app, prev) {
  return new Error(`${app}'s element indices may have changed: another agent (${prev.label}) read or changed it after you last did, so nothing ran. Observe ${app} again and use the new indices, or click by [x, y] or locate_click.`);
}

function image(buf) {
  return { type: "image", data: buf.toString("base64"), mimeType: imageSize(buf)?.mime ?? "image/jpeg" };
}
