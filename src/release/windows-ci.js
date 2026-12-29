// The Windows gate of a release (docs/releasing.md, "Windows tests"): `publish` tags and uploads only after the
// osd-windows Cloud Build of the very commit it releases ran every test and passed. A run says what it did in its
// step output (ci/gcp/windows.sh): {"tests":"full","exit":0}, or {"tests":"skipped"} when a push changed nothing the
// tests cover, which finishes green in a minute and proves nothing. Everything that is not such a pass stops the
// release: a failed or missing run, one that says nothing, a timeout, or results that cannot be read.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export const TRIGGER = "osd-windows";
export const WAIT_MS = 40 * 60 * 1000; // a run takes about 10 minutes; windows.sh gives up after 45
const POLL_MS = 30 * 1000;
const MAX_READ_ERRORS = 5; // in a row, so one network blip does not end a wait
const RUNNING = new Set(["QUEUED", "PENDING", "WORKING"]);

/** PROJECT and REGION from ci/gcp/config.sh, the one place that names them. */
export function ciConfig(text = readFileSync(new URL("../../ci/gcp/config.sh", import.meta.url), "utf8")) {
  const get = (k) => new RegExp(`^${k}=(\\S+)`, "m").exec(text)?.[1] ?? (() => { throw new Error(`ci/gcp/config.sh has no ${k}`); })();
  return { project: get("PROJECT"), region: get("REGION") };
}

/** What a run's step output says it did: {tests, exit}, or null. */
export function outcome(build) {
  for (const raw of build.results?.buildStepOutputs ?? []) {
    try {
      const o = JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
      if (o && typeof o.tests === "string") return o;
    } catch { /* another step's output */ }
  }
  return null;
}

/** Judges the osd-windows runs of one commit: {state: "passed" | "waiting" | "failed" | "skipped", build}. */
export function judge(builds) {
  const full = (b) => b.status === "SUCCESS" && outcome(b)?.tests === "full" && outcome(b).exit === 0;
  const newest = [...builds].sort((a, b) => String(b.createTime).localeCompare(String(a.createTime)));
  const passed = newest.find(full);
  if (passed) return { state: "passed", build: passed };
  if (!newest.length) return { state: "waiting", build: null };
  const running = newest.find((b) => RUNNING.has(b.status));
  if (running) return { state: "waiting", build: running };
  const failed = newest.find((b) => !(b.status === "SUCCESS" && outcome(b)?.tests === "skipped"));
  return failed ? { state: "failed", build: failed } : { state: "skipped", build: newest[0] };
}

/** The osd-windows runs of `sha`, read from the Cloud Build API with gcloud's signed-in account. */
export async function readBuilds(sha, { fetch = globalThis.fetch, token = gcloudToken } = {}) {
  const { project, region } = ciConfig();
  const query = new URLSearchParams({ pageSize: "50", filter: `substitutions.TRIGGER_NAME="${TRIGGER}" AND substitutions._SHA="${sha}"` });
  const res = await fetch(`https://cloudbuild.googleapis.com/v1/projects/${project}/locations/${region}/builds?${query}`,
    { headers: { authorization: `Bearer ${await token()}` }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Cloud Build answered HTTP ${res.status}`);
  const builds = (await res.json()).builds ?? [];
  return builds.filter((b) => b.substitutions?.TRIGGER_NAME === TRIGGER && b.substitutions?._SHA === sha);
}

const gcloudToken = () => execFileSync("gcloud", ["auth", "print-access-token"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30_000 }).trim();

/**
 * Resolves with the passing full run of `sha`; waits for one that is queued, running or not there yet. Rejects,
 * naming the reason and the run's link, on anything else. There is no way to pass without a run.
 */
export async function requireWindowsBuild(sha, { read = readBuilds, waitMs = WAIT_MS, pollMs = POLL_MS, now = Date.now,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {} } = {}) {
  const short = sha.slice(0, 7);
  const stop = (why, build) => new Error(`${TRIGGER} ${why} for ${short}${build?.logUrl ? `: ${build.logUrl}` : ""}. Nothing was tagged or uploaded. `
    + `Fix main and prepare again, or, when the run itself broke, run it again (ci/gcp/run.sh windows ${sha}) and publish again (docs/releasing.md, "Windows tests")`);
  const until = now() + waitMs;
  let errors = 0, last = null, said = "";
  for (;;) {
    let verdict = null;
    try {
      verdict = judge(await read(sha));
      errors = 0;
    } catch (e) {
      const line = String(e.message).split("\n")[0];
      log(`cannot read ${TRIGGER} results (${++errors}/${MAX_READ_ERRORS}): ${line}`);
      if (errors >= MAX_READ_ERRORS) throw stop(`results could not be read (${line})`, last);
    }
    if (verdict) {
      const { state, build } = verdict;
      last = build ?? last;
      if (state === "passed") return build;
      if (state === "failed") throw stop(build.status === "SUCCESS" ? "finished without saying that it ran the tests" : `ended ${build.status}`, build);
      if (state === "skipped") throw stop("skipped the tests (no covered file changed in that push), which is not a pass,", build);
      const line = build ? `${build.status} ${build.logUrl ?? build.id}` : "no run yet";
      if (line !== said) log(`waiting for ${TRIGGER} of ${short}: ${line}`);
      said = line;
    }
    if (now() + pollMs > until) throw stop(`did not finish within ${Math.round(waitMs / 60000)} minutes`, last);
    await sleep(pollMs);
  }
}
