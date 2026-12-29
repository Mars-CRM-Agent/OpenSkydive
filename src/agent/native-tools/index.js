// Registry and dispatcher for structured native-app fast-path tools.
// Each tool is intent-gated in toolsFor() so unrelated runs see zero extra tool schemas.
import { platform } from "../../platform/index.js";
import { APPEARANCE_HELP, APPEARANCE_PROPERTIES, runAppearance, wantsAppearance } from "./appearance.js";
import { FILES_HELP, FILES_PROPERTIES, runFiles, wantsFiles } from "./files.js";
import {
  NUMBERS_HELP, NUMBERS_PROPERTIES, PAGES_HELP, PAGES_PROPERTIES, TEXTEDIT_HELP, TEXTEDIT_PROPERTIES,
  runNumbers, runPages, runTextEdit, wantsNumbers, wantsPages, wantsTextEdit,
} from "./iwork.js";
import { KEYNOTE_HELP, KEYNOTE_PROPERTIES, runKeynote, wantsKeynote } from "./keynote.js";
import { QUICKTIME_HELP, QUICKTIME_PROPERTIES, runQuickTime, wantsQuickTime } from "./quicktime.js";
import { REMINDERS_HELP, REMINDERS_PROPERTIES, runReminders, wantsReminders } from "./reminders.js";
import { SHORTCUTS_HELP, SHORTCUTS_PROPERTIES, runShortcuts, wantsShortcuts } from "./shortcuts.js";
import { HANDOVER_HELP, HANDOVER_PROPERTIES, runHandover } from "./handover.js";

const fn = (name, description, properties, required) =>
  ({ type: "function", function: { name, description, parameters: { type: "object", properties, required } } });

const SPECS = [
  { name: "system_appearance", os: "both", wants: wantsAppearance, help: APPEARANCE_HELP, props: APPEARANCE_PROPERTIES, req: ["mode"], run: runAppearance },
  { name: "files", os: "both", wants: wantsFiles, help: FILES_HELP, props: FILES_PROPERTIES, req: ["action", "path"], run: runFiles },
  { name: "reminders", os: "darwin", wants: wantsReminders, help: REMINDERS_HELP, props: REMINDERS_PROPERTIES, req: ["action"], run: runReminders },
  { name: "shortcuts", os: "darwin", wants: wantsShortcuts, help: SHORTCUTS_HELP, props: SHORTCUTS_PROPERTIES, req: ["action"], run: runShortcuts },
  { name: "numbers", os: "darwin", wants: wantsNumbers, help: NUMBERS_HELP, props: NUMBERS_PROPERTIES, req: ["action"], run: runNumbers },
  { name: "pages", os: "darwin", wants: wantsPages, help: PAGES_HELP, props: PAGES_PROPERTIES, req: ["action", "text"], run: runPages },
  { name: "textedit", os: "darwin", wants: wantsTextEdit, help: TEXTEDIT_HELP, props: TEXTEDIT_PROPERTIES, req: ["action", "text"], run: runTextEdit },
  { name: "quicktime", os: "darwin", wants: wantsQuickTime, help: QUICKTIME_HELP, props: QUICKTIME_PROPERTIES, req: ["action"], run: runQuickTime },
  // Always offered: a check only the user may pass can appear in any task (handover.js).
  { name: "hand_to_user", os: "both", wants: () => true, help: HANDOVER_HELP, props: HANDOVER_PROPERTIES, req: ["reason"], run: runHandover },
  { name: "keynote", os: "darwin", wants: wantsKeynote, help: KEYNOTE_HELP, props: KEYNOTE_PROPERTIES, req: ["action"], run: runKeynote },
];

const BY_NAME = new Map(SPECS.map((s) => [s.name, s]));

export const nativeTools = (os = platform.name) =>
  SPECS.filter((s) => s.os === "both" || s.os === os).map((s) => fn(s.name, s.help, s.props, s.req));

export const hiddenNativeTools = (messages, os = platform.name) =>
  SPECS.filter((s) => (s.os !== "both" && s.os !== os) || !s.wants(messages)).map((s) => s.name);

export const isNativeTool = (name) => BY_NAME.has(name);

// What a run hands its native tools: the AgentRun goes in `agent`. `run` is each tool's command runner (sh.js exec by
// default, which osascript sends to its resident worker), so it is set only when the run carries one (tests).
export const nativeContext = (agent, signal) => ({ rt: agent.rt, agent, signal, ...(agent.nativeExec && { run: agent.nativeExec }) });

export async function runNativeTool(name, args, ctx = {}) {
  const spec = BY_NAME.get(name);
  if (!spec) return { text: `error: unknown native tool ${name}` };
  if (spec.os !== "both" && spec.os !== (ctx.os ?? platform.name)) {
    return { text: `error: ${name} is not available on this OS` };
  }
  return spec.run(args, ctx);
}
