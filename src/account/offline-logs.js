// `openskydive logs [--preview]`: the log upload of Settings without a running service (issue #157). The app runs
// it when the local service does not answer, so logs can still reach support in the case they matter most.
// It sends exactly what POST /account/logs sends (Cloud.logFiles: the redacted openskydive.log tail, doctor.txt,
// system.txt, the optional note) with the same device token and endpoint; nothing else is read or collected.
//   --preview   print {files: [{name, bytes}]}, as GET /account/logs
//   (default)   read {note, client} as JSON on stdin, upload, print {id}, as POST /account/logs
//   --diag-id   print {id, kind, install_id}, as GET /account/diag-id (the tray and menu-bar "Copy Diagnostic ID")
// Signed out, the upload uses this install's osa_ token (cloud.js uploadToken). A refusal prints {error, message}
// and exits 1 (for example error "signed_out" when the server takes no upload without an account).
import { Cloud } from "./cloud.js";
import { AccountStore } from "./store.js";
import { AccountApi } from "./api.js";
import { join, dirname } from "node:path";
import { platform } from "../platform/index.js";

// The service config, or, when reading it throws (the reason the service stopped, issue #157), the few
// settings the upload needs, taken the same way loadConfig takes them: the account file and server, the log folder.
export function logsConfig(load, env = process.env) {
  try { return load(env); } catch {
    return {
      account: {
        api: String(env.OPENSKYDIVE_ACCOUNT_API || "https://marsdata.ai").replace(/\/+$/, ""),
        file: env.OPENSKYDIVE_ACCOUNT_FILE || join(platform.stateDir(), "account.json"),
      },
      logDir: env.OPENSKYDIVE_LOG_DIR || platform.stateDir(),
      executor: {},
    };
  }
}

async function readStdin(input) {
  if (!input || input.isTTY) return {};
  const chunks = [];
  for await (const c of input) chunks.push(Buffer.from(c));
  const text = Buffer.concat(chunks).toString("utf8").trim();
  return text ? JSON.parse(text) : {};
}

// cfg: loadConfig()'s {account: {api, file}, logDir, executor}; deps (tests): fetch, doctor, version, home (crash reports).
export function offlineCloud(cfg, { fetch, doctor, version, home } = {}) {
  const store = new AccountStore(cfg.account.file);
  const account = { store, api: new AccountApi(cfg.account.api, fetch), get token() { return store.load().token ?? null; } };
  return new Cloud(account, { logDir: cfg.logDir, version, doctor, stateDir: dirname(cfg.account.file), home });
}

export async function logsCommand(rest, cfg, { input = process.stdin, out = process.stdout, ...deps } = {}) {
  const cloud = offlineCloud(cfg, deps);
  try {
    if (rest.includes("--diag-id")) {
      out.write(`${JSON.stringify(cloud.diagnosticId())}\n`);
      return 0;
    }
    if (rest.includes("--preview")) {
      out.write(`${JSON.stringify(await cloud.preview())}\n`);
      return 0;
    }
    const { note = "", client = "app" } = await readStdin(input);
    const r = await cloud.uploadLogs({ note: String(note ?? ""), client: String(client ?? "app") });
    out.write(`${JSON.stringify({ id: r.id })}\n`);
    return 0;
  } catch (e) {
    out.write(`${JSON.stringify({ error: e.code ?? "failed", message: e.message })}\n`);
    return 1;
  }
}
