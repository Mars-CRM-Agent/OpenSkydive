#!/usr/bin/env node
// openskydive CLI
//   openskydive serve [--port 18790]   run the app service (MCP over HTTP for every agent)
//   openskydive mcp                   stdio MCP server (for agents without HTTP MCP support); a client
//                                     of the service while it runs, so all agents share its queue
//   openskydive restart [--port 18790] restart the service (the OpenSkydive app starts it again) and wait;
//                                     waits first for a live test in the queue to finish
//   openskydive queue [--app <bundle id>]... [--local "<why>"] [-- <command>]
//                                     show the live-test queue, or run a command holding it; --app
//                                     approves and starts that app for the run, revoked on exit
//   openskydive presence stats        sum the presence gate log: minutes each judge would save
//   openskydive doctor                check the executor and the vision provider
//   openskydive logs [--preview|--diag-id]  send logs to support without the service (the app uses it while the
//                                     service is down): {note, client} JSON on stdin, prints {id};
//                                     --diag-id prints the diagnostic ID the tray and menu bar copy
//   openskydive claude [-- <args>]    start the Claude Code session that decides the command bar's
//                                     tasks (a channel session; extra args go to claude)
//   openskydive claude --args         write its config and print only its claude flags
//   openskydive claude --headless     the same decider with no terminal: Claude Code print mode, started by the
//                                     service when the user asks for Claude Code (claude-headless.js)
//   openskydive antigravity [-- <args>] the same decider on Antigravity (agy): one stream-json session
//                                     fed from the channel (src/channel/antigravity.js)
//   openskydive channel               the stdio channel bridge that session runs (src/channel/bridge.js)
//   openskydive jianying schedule|plan|rebuild <schedule.json | draft>
//                                     rebuild a 剪映 timeline from a schedule with several cursors,
//                                     then check every clip to the frame (docs/jianying.md)
//   openskydive trust allow|revoke <bundle id | App.app> | list
//                                     manage the apps the executor may control (approved
//                                     automatically when a task names one; high-risk apps never)
//   openskydive token create|list|grant|revoke-app|revoke ...
//                                     manage per-client MCP tokens and their app grants
//                                     (docs/client-tokens.md)
//   openskydive traces [show <run id> | path] [--limit 20] [--json]
//                                     local run traces: newest runs, one run's events, or the folder
//                                     (docs/run-traces.md)
import { loadConfig } from "../src/config.js";

const [cmd = "help", ...rest] = process.argv.slice(2);
const flag = (name, dflt) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : dflt; };

if (cmd === "serve") {
  // Before anything else loads: an error that stops the service is written to openskydive.log (#157).
  const { installCrashLog } = await import("../src/crash-log.js");
  const { platform } = await import("../src/platform/index.js");
  const fatal = installCrashLog({ logDir: process.env.OPENSKYDIVE_LOG_DIR || platform.stateDir() });
  try {
    const { serve } = await import("../src/http.js");
    serve({ port: Number(flag("port", process.env.OPENSKYDIVE_PORT || 18790)) });
  } catch (e) { fatal(e); }
} else if (cmd === "mcp") {
  const { runStdio } = await import("../src/stdio.js");
  const port = process.env.OPENSKYDIVE_PORT || 18790;
  const s = await runStdio({ base: `http://127.0.0.1:${port}`, log: (m) => process.stderr.write(`openskydive mcp: ${m}\n`) });
  const stop = async () => { await s.stop(); process.exit(0); };
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, stop);
  process.stdin.on("close", stop);
} else if (cmd === "restart") {
  const { restart } = await import("../src/restart.js");
  const { enterLiveQueue } = await import("../src/live-queue.js");
  await enterLiveQueue("openskydive restart", { here: true });
  process.exitCode = await restart(Number(flag("port", process.env.OPENSKYDIVE_PORT || 18790)));
} else if (cmd === "channel") {
  const { runBridge } = await import("../src/channel/bridge.js");
  const port = process.env.OPENSKYDIVE_PORT || 18790;
  await runBridge({ base: `http://127.0.0.1:${port}`, attach: !rest.includes("--tools-only"), log: (m) => process.stderr.write(`openskydive channel: ${m}\n`) });
} else if (cmd === "claude") {
  const { launchClaude, printArgs } = await import("../src/channel/launch.js");
  if (rest[0] === "--headless") {
    const { launchHeadless } = await import("../src/channel/claude-headless.js");
    process.exitCode = await launchHeadless(rest[1] === "--" ? rest.slice(2) : rest.slice(1));
  } else if (rest[0] === "--args") {
    const extra = rest[1] === "--" ? rest.slice(2) : rest.slice(1);
    process.exitCode = printArgs(extra);
  } else {
    process.exitCode = await launchClaude(rest[0] === "--" ? rest.slice(1) : rest);
  }
} else if (cmd === "antigravity" && rest[0] === "--headless") {
  const { launchAgyHeadless } = await import("../src/channel/antigravity-headless.js");
  process.exitCode = await launchAgyHeadless(rest[1] === "--" ? rest.slice(2) : rest.slice(1));
} else if (cmd === "antigravity") {
  const { launchAntigravity } = await import("../src/channel/antigravity.js");
  process.exitCode = await launchAntigravity(rest[0] === "--" ? rest.slice(1) : rest);
} else if (cmd === "doctor") {
  const cfg = loadConfig();
  const { doctorLines, visionDoctorLine } = await import("../src/executor/native/doctor.js");
  for (const l of await doctorLines(cfg.executor)) console.log(l);
  console.log(await visionDoctorLine(cfg.provider));
} else if (cmd === "logs") {
  const { logsCommand } = await import("../src/account/offline-logs.js");
  const { readFileSync } = await import("node:fs");
  const version = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
  const { logsConfig } = await import("../src/account/offline-logs.js");
  const cfg = logsConfig(loadConfig); // a config that stops the service must not stop its log upload
  const { doctorLines } = await import("../src/executor/native/doctor.js");
  const { applyProxy } = await import("../src/net/proxy.js");
  await applyProxy().catch(() => {}); // the same route to the account server as the service takes
  const code = await logsCommand(rest, cfg, { version, doctor: () => doctorLines(cfg.executor) });
  process.stdout.write("", () => process.exit(code)); // a helper connection the doctor opened must not keep it running
} else if (cmd === "queue") {
  const { queueCommand } = await import("../src/live-queue.js");
  process.exitCode = await queueCommand(rest);
  if (!rest.length) {
    const { printWork } = await import("../src/queue-view.js");
    await printWork(Number(process.env.OPENSKYDIVE_PORT || 18790));
  }
} else if (cmd === "presence") {
  const { presenceCommand } = await import("../src/presence-stats.js");
  process.exitCode = presenceCommand(rest);
} else if (cmd === "jianying") {
  const { jianyingCommand } = await import("../src/jianying/cli.js");
  process.exitCode = await jianyingCommand(rest);
} else if (cmd === "trust") {
  const { trust } = await import("../src/trust.js");
  process.exitCode = trust(rest);
} else if (cmd === "token") {
  const { tokenCommand } = await import("../src/tokens-cli.js");
  process.exitCode = tokenCommand(rest);
} else if (cmd === "traces") {
  const { tracesCommand } = await import("../src/telemetry/cli.js");
  process.exitCode = tracesCommand(loadConfig(), rest);
} else {
  console.log("usage: openskydive serve [--port 18790] | mcp | restart | queue [--app <bundle id>]... [-- <command>] | claude [-- <claude args>] | antigravity [-- <agy args>] | channel [--tools-only] | doctor | logs [--preview|--diag-id] | jianying schedule|plan|rebuild <source> | presence stats [--file <log>] [--json] | trust allow|revoke <app> | trust list | token create|list|grant|revoke-app|revoke | traces [show <run id> | path]");
}
