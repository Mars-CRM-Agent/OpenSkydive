// Idempotent teardown and signal handling for bench/compare/run.js: closes the active backend,
// revokes approvals added during the run, and quits only apps that were not running beforehand
// and were actually touched or started by this run.
const SIGNAL_CODE = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
const CURSOR = "com.todesktop.230313mzl4w4u92";

export function createRunCleanup({
  live,
  wasRunning,
  touchedApps,
  startedApps = () => [],
  approvedBefore,
  listApproved,
  revoke,
  quitIfStarted,
  keepCursor = false,
  cursorPids = async () => [],
  killPid = (pid) => process.kill(pid),
  say = (m) => console.error(m),
}) {
  let pending = null;
  const run = async () => {
    const errors = [];
    const step = async (name, fn) => {
      try { await fn(); } catch (e) { errors.push(`${name}: ${e.message}`); say(`cleanup ${name} failed: ${e.message}`); }
    };
    if (live.backend) {
      const b = live.backend;
      live.backend = null;
      await step("backend.close", () => b.close?.());
    }
    await step("approvals", () => {
      for (const id of listApproved()) {
        if (!approvedBefore.has(id)) { revoke(id); say(`revoked approval: ${id}`); }
      }
    });
    const toClose = new Set([...touchedApps, ...startedApps()]);
    for (const [app, was] of Object.entries(wasRunning)) {
      if (was || app === CURSOR || !toClose.has(app)) continue;
      await step(`quit:${app}`, () => quitIfStarted(app, false));
    }
    for (const app of startedApps()) {
      if (app === CURSOR || Object.prototype.hasOwnProperty.call(wasRunning, app)) continue;
      await step(`quit:${app}`, () => quitIfStarted(app, false));
    }
    if (!keepCursor) {
      await step("cursor", async () => {
        for (const pid of await cursorPids()) {
          try { killPid(pid); } catch { /* gone */ }
        }
      });
    }
    return errors;
  };
  return () => (pending ??= run());
}

export function installSignalCleanup({ live, cleanup, exit = (code) => process.exit(code), say = (m) => console.error(m) }) {
  const onSignal = (sig) => {
    if (!live.interrupted) {
      live.interrupted = sig;
      say(`interrupted (${sig}), cleaning up apps started by this run...`);
    }
    Promise.resolve(cleanup()).finally(() => exit(SIGNAL_CODE[sig] ?? 130));
  };
  for (const sig of Object.keys(SIGNAL_CODE)) process.on(sig, onSignal);
  return () => { for (const sig of Object.keys(SIGNAL_CODE)) process.off(sig, onSignal); };
}
