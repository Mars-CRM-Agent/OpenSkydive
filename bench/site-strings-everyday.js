// Page text of the everyday-tasks benchmark (bench/site-everyday.js), English. Numbers, versions and
// dates are filled in by the generator from the results; nothing here states a result. Chinese text:
// site-strings-everyday-zh.js.
import { ZH_CN, ZH_TW } from "./site-strings-everyday-zh.js";

const s = (x) => (x == null ? "–" : `${x.toFixed(1)} s`);
// "round 4 (9 tasks), round 3 (Build a shortcut)"
// Takes marked Not applicable (bench/results/everyday-not-applicable.json), named after the scores.
const naText = (m) => (m.na?.length ? ` Not applicable to ${m.na[0].name} since v${m.na[0].since} (browsers are not controlled by default), so not counted: ${m.na.map((x) => x.task).join(", ")}.` : "");
const parts = (split) => split.map((p) => `round ${p.round} (${p.ids.length > 3 ? `${p.ids.length} tasks` : p.names.join(", ")})`).join(", ");

const EN = {
  dir: "", lang: "en", og: "en_US",
  tool: { osd: "OpenSkydive", skydive: "Skydive (ChatGPT app)", freefall: "Freefall" },
  input: { osd: "instruction sent to its built-in planner", skydive: "spoken into its voice input (synthetic voice)", freefall: "typed into its command box" },
  navTitle: "10 everyday Mac tasks: OpenSkydive vs Skydive vs Freefall · Benchmarks · OpenSkydive",
  title: "10 everyday Mac tasks: OpenSkydive, Skydive and Freefall on video",
  description: (m) => `Recorded benchmark: the same instruction for 10 everyday macOS tasks given to OpenSkydive, Skydive (ChatGPT app) and Freefall (Skydive and Freefall once, OpenSkydive ${m.osdReps} times with its median take shown), pass by independent readback. ${m.ranked.map((t) => `${t.name} ${t.passes}/${t.total}`).join(", ")}. Videos, method and JSON.`,
  eyebrow: "Benchmarks · everyday tasks on video",
  lede: "Ten tasks people show computer-use agents doing on a Mac. Each tool got the same instruction on camera: Skydive and Freefall once, OpenSkydive several times in its newest round, with its median take shown. A separate check of the app state decided pass or fail.",
  summary: "Summary",
  sentence: (m) => `On ${m.n} everyday macOS tasks, each given to each tool with the same instruction (Skydive and Freefall once, OpenSkydive ${m.osdReps} times with its median take counted) and judged by an independent readback (180 s cap), ${m.ranked.map((t) => `${t.name} passed ${t.passes}/${t.total} (median ${s(t.median)} over its passes)`).join(", ")}. OpenSkydive's takes: ${parts(m.osdSplit)}, recorded ${m.osdDates}; Freefall's: ${parts(m.ffSplit)}; Skydive's: round 1. Recorded ${m.baseDates} for Skydive and Freefall.${naText(m)}`,
  source: "Source: OpenSkydive's own recordings and checks, not an independent leaderboard. Every take is on video, and the data is machine-readable:",
  matrix: "Results by task",
  matrixSub: "PASS or FAIL and seconds from the end of the instruction to the first passing readback (for a FAIL: when the take ended). One take per tool and task; for OpenSkydive, the median of its takes in the newest round. Each task links to its comparison page with the video.",
  slowNotice: "When these runs were recorded on December 17, 7 of the 10 Skydive recordings showed a slow-network warning, so their times are not a speed comparison. We are re-recording under stricter rules.",
  thTask: "Task", thTool: "Tool", thResult: "Result", thTime: "Time", thReason: "What happened", thPasses: "Passed", thMedian: "Median time of passes",
  headline: "Headline",
  thVersion: "Version", thModel: "Model", thInput: "How the instruction was given", thDates: "Recorded",
  pass: "PASS", fail: "FAIL", na: "N/A", naRecorded: "recorded", naNote: naText,
  method: "Method",
  m: [
    "Same instruction for every tool: one English sentence, verbatim on each task page. No tool got a per-task playbook or a retry.",
    "OpenSkydive's newest round records every task several times in a row on the same build. The take shown and counted is the median one (a FAIL counts as slower than any pass), never the fastest; every take's time is listed with it.",
    "Pass is decided by an independent readback of the app state (System Settings, the file on disk, the Keynote export, the Shortcuts database, Reminders by Apple events), polled every 250 ms. A tool's own \"done\" never counts.",
    "Reminder readback: from round 4 on it asks Reminders at most every 5 s, for every tool, because back-to-back Apple-event queries keep Reminders from showing a reminder that was just added (it appeared 3–6 s after the queries stopped). Reminder times from round 4 on are therefore ±5 s. Earlier reminder takes used the 250 ms readback, which can only miss a pass, never report a false one.",
    "Time runs from the end of the instruction to the start of the first passing readback. A take ends at the 180 s cap, or 10 s after the tool says it is done.",
    "OpenSkydive: the instruction goes to its built-in planner over its local API (POST /agent), in the background.",
    "Skydive: its bar would not take typed keys from our harness, so the instruction is spoken into its voice input with a synthetic voice. Its clock starts when the spoken sentence ends; the speaking time (shown per take) is not counted.",
    "Freefall: typed into its command box, in its default background mode. Freefall asks a person to confirm some steps (typing several lines, a risky key). In round 1 its confirmations were on and nobody answered them, so it stopped at 'Waiting for you'. From round 4 on they are off (its own setting confirmations = false), so it runs on unattended, and the video marks each step that would have waited for a person (\"Needs a person's OK\"); the count is on each row. OpenSkydive and Skydive have no such step.",
    "Retakes only when the harness broke a take (another window in the frame, a locked screen, an instruction that never reached the tool, a usage pause, our own setup error, or private data on screen). A fair failure is never retaken. Discarded takes are counted by reason in the JSON.",
  ],
  tools: "Tools, versions and models",
  history: "OpenSkydive round by round",
  historySub: "OpenSkydive was fixed and recorded again between rounds (its newest round several times per task, median shown); the other two tools were recorded once. Same ten tasks and readbacks in every round.",
  thRound: "Round", thPassesRound: "Passed", thBuilds: "Builds", thModels: "Planner models",
  limits: "Limits",
  l: (m) => [
    `Skydive and Freefall have one take per task, and a single run can be lucky or unlucky. OpenSkydive's newest round has ${m.osdReps} takes per task and shows the median one. Read the matrix as ten recorded examples, not as rates.`,
    `Skydive and Freefall were recorded on ${m.baseDates}; OpenSkydive's takes on ${m.osdDates}, after fixes made between rounds. Model and app versions moved in that time.`,
    `OpenSkydive's takes come from ${parts(m.osdSplit)}: ${m.osdBuilds.length} build(s) and planner model(s) ${m.osdModels.join(", ")}. A task not yet recorded in the newest round keeps its previous take. Each take's round, build and model are listed with it.`,
    "The input routes differ: Skydive heard a synthetic voice, Freefall and OpenSkydive got text. A voice route can lose punctuation (see rename-files).",
    "Freefall's takes mix two settings: round 1 with confirmations on and nobody answering, round 4 with confirmations off. Each row says which; with a person approving each step it may behave differently again.",
    "The tasks follow what OpenAI and the press showed for Skydive at its launch (December 2026), not usage data. Most takes ran on one Mac (Mac Studio), while Freefall's game-2048 retake (2026-12-23) ran on a MacBook Pro (Mac16,5, Apple M4 Max, 16-core, macOS 27.2.1) with the same appearance and window layout; timing differences may reflect the different machine.",
  ],
  data: "Data for agents and scripts",
  dataText: "Every number on this page, per take, with versions, models, input route, readback, video URL and page URL:",
  videos: "Videos",
  demos: "All 10 tests on video",
  demosSub: "One real run per tool (OpenSkydive: its median take), side by side at real speed (not sped up). Videos load and play while on screen and pause when scrolled away.",
  detailsLink: "Details & readback →",
  videoNote: (src) => `One real run per tool (OpenSkydive: its median take), side by side, synced at the instruction; not sped up, so the clock is a result. Privacy blur over personal text and over OpenSkydive's voice bar. Source clip:${src ? ` ${src}.` : ""}`,
  instruction: "Instruction (verbatim, the same for all three tools)",
  readback: "What the readback checks",
  results: "Result",
  osdHistory: "OpenSkydive in each round",
  spoken: (sec) => `spoken in ${sec}`,
  readbackSaw: "Readback:",
  reps: (xs) => `Median of ${xs.length} takes in this round: ${xs.map((x) => (x.pass ? s(x.seconds) : `FAIL ${s(x.seconds)}`)).join(", ")}.`,
  confirmations: "Freefall confirmations:",
  confirm: { unanswered: "on; nobody answered", harness: "on; the harness stood ready to approve them", off: (n) => `off; ${n ?? "?"} step(s) would have asked a person` },
  thRoundCol: "Round",
  back: "All 10 tasks",
  main: "All benchmarks",
  prev: "Previous task", next: "Next task",
  taskTitle: (t) => `${t} · OpenSkydive vs Skydive vs Freefall`,
  taskDesc: (t, inst, line) => `${t}: "${inst}" given to OpenSkydive, Skydive (ChatGPT app) and Freefall, recorded on video (OpenSkydive: median of its takes), pass by independent readback. ${line}`,
  taskLine: (rows) => rows.map((r) => `${r.name} ${r.na ? "N/A" : `${r.pass ? "PASS" : "FAIL"} ${r.label ?? s(r.seconds)}`}`).join(", ") + ".",
  scen: {
    "dark-mode": ["Turn on Dark Mode", "`defaults read -g AppleInterfaceStyle` returns Dark."],
    "game-2048": ["Play 2048 in Chrome", "The local 2048 page counted at least 20 arrow keys (shown in its title)."],
    "html-page": ["Write an HTML page in TextEdit", "osd-compare/fish.html holds a real heading \"Fish facts\" and at least three list items, and a Safari tab shows that file."],
    "pages-letter": ["Write a letter in Pages", "A new Pages document names Alex, Friday and 3 on at least two lines."],
    "keynote-chart": ["Change a Keynote chart", "Exported from the open deck, the chart is a bar chart, not a pie, with no legend."],
    "quicktime-scrub": ["Find the red frame in QuickTime", "QuickTime is paused between 11.95 s and 13.0 s (the red frame is at 12.0–12.97 s)."],
    "shortcuts-build": ["Build a shortcut", "The Shortcuts database holds \"Say Hello\" with a show action and the text Hello."],
    "rename-files": ["Rename five photos", "The folder holds exactly trip-1 … trip-5, each one of the original photos with its own extension."],
    "pdf-to-sheet": ["Copy a PDF table into Numbers", "An open Numbers table holds the same 12 values as the PDF's 4 × 3 table."],
    "reminder": ["Add a reminder", "Reminders has an open \"Call the dentist\" due tomorrow at 09:00."],
  },
};

export const EVERYDAY = { en: EN, "zh-CN": ZH_CN, "zh-TW": ZH_TW };
