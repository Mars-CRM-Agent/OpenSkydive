// Why the service stopped (issue #157). An error nothing caught, or a promise rejected with nobody waiting for it,
// ends the process; before it does, the reason goes to openskydive.log (where a log upload finds it) and one short
// line goes to stderr for the app, which shows it next to "exited". The process still exits with status 1:
// an error is never swallowed so a broken service keeps running half dead.
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

// The stderr line the apps look for (ServiceSupervisor.swift, ServiceSupervisor.cs): the last one wins.
export const FATAL_PREFIX = "openskydive: fatal:";

// The first line of an error's message, short enough for a status row.
export function fatalSummary(err) {
  const raw = err instanceof Error ? `${err.name}: ${err.message}` : `${String(err)}`;
  const line = raw.split(/\r?\n/).find((l) => l.trim()) ?? "unknown error";
  return line.trim().slice(0, 200);
}

// Writes the reason to <logDir>/openskydive.log (same line format as Runtime.log) and stderr. Never throws.
export function recordFatal(err, origin, { logDir, stderr = process.stderr, now = () => new Date(), pid = process.pid } = {}) {
  const detail = err instanceof Error ? (err.stack || `${err.name}: ${err.message}`) : String(err);
  try {
    if (logDir) {
      mkdirSync(logDir, { recursive: true });
      appendFileSync(join(logDir, "openskydive.log"), `${now().toISOString()} ${pid} app: stopped by ${origin}: ${detail}\n`);
    }
  } catch { /* the log folder is gone or read-only: stderr below still carries the reason */ }
  try { stderr.write(`${FATAL_PREFIX} ${fatalSummary(err)}\n`); } catch { /* stderr closed */ }
}

// Installs the handlers once per process. `exit` and `proc` are injectable for the tests.
export function installCrashLog({ logDir, proc = process, exit = (code) => proc.exit(code), stderr = proc.stderr } = {}) {
  let done = false;
  const fatal = (origin) => (err) => {
    if (done) return; // a second error while the first is being written
    done = true;
    recordFatal(err, origin, { logDir, stderr });
    exit(1);
  };
  proc.on("uncaughtException", fatal("uncaughtException"));
  proc.on("unhandledRejection", fatal("unhandledRejection"));
  return fatal("startup");
}
