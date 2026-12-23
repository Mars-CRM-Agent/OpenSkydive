// Mars-billed command-bar tasks (docs/clients/mars-billing.md): the mars_task envelope a paired Mars app sends with
// POST /ui/command-bar. Off by default (account.marsBilling or OPENSKYDIVE_MARS_BILLING=1). The endpoint and the
// credential belong to that one bar session and live only in memory: never in the config, account.json, logs, traces,
// run records or events. Accepted origins are fixed; beta needs a development setting.
import { ApiError } from "../pair/guard.js";

export const MARS_PATH = "/api/openskydive/mars/v1";
export const RELEASE_ORIGINS = ["https://marsdata.ai", "https://canary.marsdata.ai"];
export const DEV_ORIGINS = ["https://beta.brezza.fun:8023"];

export function marsEnabled(cfg = {}, env = process.env) {
  return env.OPENSKYDIVE_MARS_BILLING === "1" || cfg.account?.marsBilling === true;
}

/** The origins a mars_task may name: the two release hosts, plus beta only under a development setting. */
export function allowedOrigins(cfg = {}, env = process.env) {
  const dev = env.OPENSKYDIVE_MARS_ALLOW_BETA === "1" || cfg.account?.marsDevOrigins === true;
  return dev ? [...RELEASE_ORIGINS, ...DEV_ORIGINS] : [...RELEASE_ORIGINS];
}

const UUIDISH = /^[0-9a-zA-Z_-]{8,80}$/;

/** Checks base_url: https, no user info, an allowed origin with its exact port, the Mars path, no query or fragment. */
export function checkBaseUrl(raw, origins) {
  let u;
  try { u = new URL(String(raw ?? "")); } catch { throw new ApiError(400, "mars_task_invalid", "mars_task.base_url is not a URL"); }
  if (u.protocol !== "https:") throw new ApiError(400, "mars_task_invalid", "mars_task.base_url must be https");
  if (u.username || u.password) throw new ApiError(400, "mars_task_invalid", "mars_task.base_url must not carry user info");
  if (u.search || u.hash) throw new ApiError(400, "mars_task_invalid", "mars_task.base_url must not carry a query or fragment");
  // URL drops a default port, so "https://marsdata.ai:443" and "https://marsdata.ai" compare equal, and any other port does not.
  if (!origins.includes(u.origin)) throw new ApiError(403, "mars_origin_forbidden", `mars_task.base_url origin ${u.origin} is not accepted`);
  if (u.pathname.replace(/\/+$/, "") !== MARS_PATH) throw new ApiError(400, "mars_task_invalid", `mars_task.base_url must end in ${MARS_PATH}`);
  return `${u.origin}${MARS_PATH}`;
}

/**
 * The checked envelope, or null when the request has none. mars_task needs mode "text" and region "intl": CN answers
 * 451 and a missing region was already refused with 400 region_required (bar/session.js).
 */
export function marsTask(body, { cfg = {}, env = process.env, now = Date.now } = {}) {
  const t = body.mars_task;
  if (t === undefined || t === null) return null;
  if (!marsEnabled(cfg, env)) throw new ApiError(403, "mars_billing_disabled", "Mars-billed tasks are turned off in this OpenSkydive");
  if (typeof t !== "object" || Array.isArray(t)) throw new ApiError(400, "mars_task_invalid", "mars_task must be an object");
  if (body.region !== "intl") throw new ApiError(451, "mars_region_blocked", "Mars-billed tasks are not available in this region");
  if ((body.mode ?? "text") !== "text") throw new ApiError(400, "mars_task_invalid", 'mars_task needs mode "text"');
  if (!UUIDISH.test(String(t.task_id ?? ""))) throw new ApiError(400, "mars_task_invalid", "mars_task.task_id is missing");
  if (!Number.isInteger(t.segment) || t.segment < 1) throw new ApiError(400, "mars_task_invalid", "mars_task.segment must be a positive integer");
  if (typeof t.credential !== "string" || t.credential.length < 16 || t.credential.length > 4096 || /\s/.test(t.credential)) throw new ApiError(400, "mars_task_invalid", "mars_task.credential is missing");
  const expires = Date.parse(String(t.expires_at ?? ""));
  if (!Number.isFinite(expires) || expires <= now()) throw new ApiError(400, "mars_task_invalid", "mars_task.expires_at is missing or past");
  const baseUrl = checkBaseUrl(t.base_url, allowedOrigins(cfg, env));
  return new MarsTask({ taskId: t.task_id, segment: t.segment, baseUrl, credential: t.credential, expiresAt: expires });
}

// The credential sits in a private field: JSON.stringify, util.inspect and log lines of a session never show it.
export class MarsTask {
  #credential;
  constructor({ taskId, segment, baseUrl, credential, expiresAt }) {
    Object.assign(this, { taskId, segment, baseUrl, expiresAt });
    this.#credential = credential;
  }
  credential() { return this.#credential; }
  toJSON() { return { task_id: this.taskId, segment: this.segment, base_url: this.baseUrl }; }
  [Symbol.for("nodejs.util.inspect.custom")]() { return `MarsTask(${this.taskId}#${this.segment})`; }
}
