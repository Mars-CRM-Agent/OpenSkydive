// Mars-owned command bars (docs/clients/mars-billing.md): the switch that turns them on (off by default:
// account.marsBilling or OPENSKYDIVE_MARS_BILLING=1), the Mars origins this service talks to (beta only under a
// development setting), the model path, and MarsTask, a task grant whose credential lives in a private field.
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
