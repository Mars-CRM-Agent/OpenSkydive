// The app that hosts this service, and what keeps the service from driving apps (#224). On macOS
// OpenSkydive.app starts the service as its child, so the service runs under the app's
// Accessibility and Screen Recording grants. When the app dies without stopping it (a crash, a
// force quit, an installer's kill), the service is reparented to launchd, keeps answering and has
// lost those grants. hostWatch notices that; /health lists it in `degraded`, and the app replaces
// such a service when it starts again (app ServiceOrphan.swift). A service started any other way
// (a terminal, a test, a LaunchAgent) has no host app and is never reported as orphaned.
import { execFileSync } from "node:child_process";
import { platform } from "./platform/index.js";

const APP_EXE = /^(.*\.app)\/Contents\/MacOS\/OpenSkydive$/;
const psComm = (pid) => execFileSync("ps", ["-o", "comm=", "-p", String(pid)]).toString().trim();
const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };

// state(): {pid, app, gone} while an OpenSkydive app started this service, else null. The parent is
// read on the first call; call it at startup, while the parent still lives.
export function hostWatch({ os = platform.name, ppid = () => process.ppid, comm = psComm, alive = isAlive } = {}) {
  const pid = ppid();
  let app;
  const read = () => {
    if (app !== undefined) return app;
    if (os !== "darwin") return (app = null);
    try { app = APP_EXE.exec(comm(pid))?.[1] ?? null; } catch { app = null; }
    return app;
  };
  return {
    state() {
      if (!read()) return null;
      return { pid, app, gone: ppid() !== pid || !alive(pid) };
    },
  };
}

export const serviceHost = hostWatch();

// [{code, detail}] for each condition that keeps the service from driving apps; [] when none.
export function degradedReasons({ host, ax, helper }) {
  const out = [];
  if (host?.gone) out.push({ code: "host_app_gone", detail: `${host.app} (pid ${host.pid}) has quit; this service lost its Accessibility and Screen Recording grants` });
  if (ax === false) out.push({ code: "ax_untrusted", detail: "this service has no Accessibility permission" });
  if (helper?.error) out.push({ code: "helper_unavailable", detail: helper.error });
  return out;
}

// The cause a failed helper launch adds when the host app is gone, or null.
export function hostHint(host) {
  return host?.gone ? `the OpenSkydive app that started this service (pid ${host.pid}) has quit; reopen OpenSkydive so it hosts the service again` : null;
}
