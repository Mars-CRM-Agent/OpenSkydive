// The 剪映 rebuild: put every clip of a schedule on the timeline at its time, with up to four cursors
// at once, and check each start to the frame. One list of calls serves every caller: a deciding
// agent gets it from {jianying: {plan}} and sends the calls itself; `openskydive jianying rebuild`
// sends them over MCP. The order matters:
//   1. add       cards go on the timeline at the playhead (0 s on a fresh draft), one track each
//   2. prepare   snapping off (it would pull moved clips onto other edges), then measure the scale
//                (ruler clicks move the playhead, so this comes after the adds)
//   3. align     the cursors move their clips at the same time
//   4. restore   snapping as it was
//   5. verify    each clip's start, read from 剪映's playhead
import { timecode } from "./geometry.js";
import { split } from "./schedule.js";

export const DEFAULT_APP = "剪映";

const together = (app, groups, step) => groups.length === 1
  ? { tool: "act", args: { app, state: "none", steps: [step(groups[0].clips)] } }
  : { tool: "act_together", args: { plans: groups.map((g) => ({ cursor: g.cursor, app, state: "none", steps: [step(g.clips)] })) } };

export function rebuildCalls(schedule, { app = DEFAULT_APP, cursors = 4 } = {}) {
  const fps = schedule.fps ?? 30;
  const groups = split(schedule.clips, cursors);
  // Clips added at 0 s that belong at 0 s stay: only the others need a cursor to move them.
  const moving = schedule.clips.filter((c) => c.at >= 0.5 / fps);
  const movers = moving.length ? split(moving, cursors) : null;
  const entries = (cs) => cs.map((c) => ({ clip: c.name, at: c.at }));
  return [
    { phase: "add", ...together(app, groups, (cs) => ({ jianying: { add: cs.map((c) => c.name), fps } })) },
    { phase: "prepare", tool: "act", args: { app, state: "none", steps: [{ jianying: { snapping: "off" } }, { jianying: { calibrate: true, fps } }] } },
    ...(movers ? [{ phase: "align", ...together(app, movers, (cs) => ({ jianying: { align: entries(cs), fps } })) }] : []),
    { phase: "restore", tool: "act", args: { app, state: "none", steps: [{ jianying: { snapping: "restore" } }] } },
    { phase: "verify", tool: "act", args: { app, state: "none", steps: [{ jianying: { verify: entries(schedule.clips), fps } }] } },
  ];
}

// The calls as text for a deciding agent: one numbered call per line, to send in this order.
export function callsText(schedule, opts) {
  const calls = rebuildCalls(schedule, opts);
  const skipped = schedule.skipped?.length ? `\nNot rebuilt (place these by hand or leave them): ${schedule.skipped.map((s) => `${s.name} (${s.reason})`).join("; ")}.` : "";
  return `Rebuild of ${schedule.clips.length} clip(s) at ${schedule.fps ?? 30} fps. With the draft open in 剪映's editor and these files in its media panel, send these ${calls.length} calls in order, each as written; ` +
    `when one fails, its error says what to repeat.${skipped}\n` +
    calls.map((c, i) => `${i + 1}. ${c.phase}: ${c.tool} ${JSON.stringify(c.args)}`).join("\n");
}

// The verify rows of a verify step's note ("JSON [...]" on its last line), or null.
export function verifyRows(text) {
  const m = /^JSON (\[.*\])$/m.exec(String(text ?? ""));
  try { return m ? JSON.parse(m[1]) : null; } catch { return null; }
}

// A Markdown report of a rebuild: the schedule, each phase's time, and the frame check.
export function report({ schedule, phases, rows, app }) {
  const fps = schedule.fps ?? 30;
  const tc = (t) => (t == null ? "?" : timecode(t, fps));
  const ok = (rows ?? []).filter((r) => r.frames === 0).length;
  const lines = [
    `# 剪映 rebuild report`,
    "",
    `App: ${app}. Clips: ${schedule.clips.length}. Frame rate: ${fps} fps. On the target frame: ${ok}/${rows?.length ?? 0}.`,
    "",
    "| Phase | Result | Time |",
    "|---|---|---|",
    ...phases.map((p) => `| ${p.phase} | ${p.ok ? "ok" : `failed: ${p.error.replace(/\|/g, "/").slice(0, 200)}`} | ${(p.ms / 1000).toFixed(1)} s |`),
    "",
    "| Clip | Target | Found | Frames off | Read from |",
    "|---|---|---|---|---|",
    ...(rows ?? []).map((r) => `| ${r.clip} | ${tc(r.target)} | ${tc(r.found)} | ${r.frames ?? "?"} | ${r.by} |`),
  ];
  if (schedule.skipped?.length) lines.push("", "Not rebuilt:", ...schedule.skipped.map((s) => `- ${s.name}: ${s.reason}`));
  return lines.join("\n") + "\n";
}

