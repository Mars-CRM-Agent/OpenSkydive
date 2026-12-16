#!/usr/bin/env node
// openskydive CLI
//   openskydive serve [--port 18790]   run the app service (MCP over HTTP for every agent)
//   openskydive mcp                   stdio MCP server (for agents without HTTP MCP support); a client
//                                     of the service while it runs, so all agents share its queue
//   openskydive restart [--port 18790] restart the service (OpenSkydive.app starts it again) and wait;
//                                     waits first for a live test in the queue to finish
//   openskydive queue [--app <bundle id>]... [-- <command>]
//                                     show the live-test queue, or run a command holding it; --app
//                                     approves and starts that app for the run, revoked on exit
//   openskydive doctor                check the executor and the vision provider
//   openskydive claude [-- <args>]    start the Claude Code session that decides the command bar's
//                                     tasks (a channel session; extra args go to claude)
//   openskydive claude --args         write its config and print only its claude flags
//   openskydive antigravity [-- <args>] the same decider on Antigravity (agy): one stream-json session
//                                     fed from the channel (src/channel/antigravity.js)
//   openskydive channel               the stdio channel bridge that session runs (src/channel/bridge.js)
//   openskydive jianying schedule|plan|rebuild <schedule.json | draft>
//                                     rebuild a 剪映 timeline from a schedule with several cursors,
//                                     then check every clip to the frame (docs/jianying.md)
//   openskydive trust allow|revoke <bundle id | App.app> | list
//                                     manage the apps the executor may control (approved
//                                     automatically when a task names one; high-risk apps never)
import { loadConfig } from "../src/config.js";

const [cmd = "help", ...rest] = process.argv.slice(2);
const flag = (name, dflt) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : dflt; };

if (cmd === "serve") {
  const { serve } = await import("../src/http.js");
  serve({ port: Number(flag("port", process.env.OPENSKYDIVE_PORT || 18790)) });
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
  await enterLiveQueue("openskydive restart");
  process.exitCode = await restart(Number(flag("port", process.env.OPENSKYDIVE_PORT || 18790)));
} else if (cmd === "channel") {
  const { runBridge } = await import("../src/channel/bridge.js");
  const port = process.env.OPENSKYDIVE_PORT || 18790;
  await runBridge({ base: `http://127.0.0.1:${port}`, attach: !rest.includes("--tools-only"), log: (m) => process.stderr.write(`openskydive channel: ${m}\n`) });
} else if (cmd === "claude") {
  const { launchClaude, printArgs } = await import("../src/channel/launch.js");
  if (rest[0] === "--args") {
    const extra = rest[1] === "--" ? rest.slice(2) : rest.slice(1);
    process.exitCode = printArgs(extra);
  } else {
    process.exitCode = await launchClaude(rest[0] === "--" ? rest.slice(1) : rest);
  }
} else if (cmd === "antigravity") {
  const { launchAntigravity } = await import("../src/channel/antigravity.js");
  process.exitCode = await launchAntigravity(rest[0] === "--" ? rest.slice(1) : rest);
} else if (cmd === "doctor") {
  const cfg = loadConfig();
  const { doctorLines } = await import("../src/executor/native/doctor.js");
  for (const l of await doctorLines(cfg.executor)) console.log(l);
  try {
    const r = await fetch(`${cfg.provider.baseUrl}/models`, { signal: AbortSignal.timeout(5000) });
    console.log(`vision    ${cfg.provider.name} (${cfg.provider.model}, ${cfg.provider.convention}, stream=${cfg.provider.stream ?? true}) HTTP ${r.status} at ${cfg.provider.baseUrl}`);
  } catch (e) {
    console.log(`vision    ${cfg.provider.name} UNREACHABLE at ${cfg.provider.baseUrl}: ${e.message}`);
  }
} else if (cmd === "queue") {
  const { queueCommand } = await import("../src/live-queue.js");
  process.exitCode = await queueCommand(rest);
  if (!rest.length) {
    const { printWork } = await import("../src/queue-view.js");
    await printWork(Number(process.env.OPENSKYDIVE_PORT || 18790));
  }
} else if (cmd === "jianying") {
  const { jianyingCommand } = await import("../src/jianying/cli.js");
  process.exitCode = await jianyingCommand(rest);
} else if (cmd === "trust") {
  const { trust } = await import("../src/trust.js");
  process.exitCode = trust(rest);
} else {
  console.log("usage: openskydive serve [--port 18790] | mcp | restart | queue [--app <bundle id>]... [-- <command>] | claude [-- <claude args>] | antigravity [-- <agy args>] | channel [--tools-only] | doctor | jianying schedule|plan|rebuild <source> | trust allow|revoke <app> | trust list");
}
