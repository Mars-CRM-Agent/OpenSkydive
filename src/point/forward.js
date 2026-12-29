// Forwarding a batch of point shots (docs/point-shots.md):
//   orca   into a bot's chat in Orca (its Home Chat, or a chat id), with `orca agent send`. The text is the
//          batch's notes.md (words first, then each mark's absolute image paths), which a bot on the same
//          computer opens.
//   model  to the vision model OpenSkydive already uses: the marked images and the words, and its
//          answer comes back as the result.
import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { notes } from "./store.js";
import { encodeShot, SHOT_WIDTH } from "../agent/shots.js";
import { imageSize } from "../vision/grounding.js";

const MAC_ORCA = "/Applications/Orca.app/Contents/Resources/bin/orca";

// The orca CLI: the configured path, then PATH, then the macOS app bundle. On Windows only orca.exe counts: Orca
// puts orca.cmd in the same folder, but Node refuses to start a .cmd without a shell (spawn EINVAL), and
// cmd.exe would cut a message at its first line break.
export function orcaCli(cfg = {}, env = process.env, exists = existsSync, os = process.platform) {
  if (cfg.orcaCli) return cfg.orcaCli;
  const win = os === "win32";
  const dirs = String(env.PATH ?? "").split(win ? ";" : ":").filter(Boolean)
    .concat(win ? [] : [join(homedir(), ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin"]);
  for (const d of dirs) { const f = join(d, win ? "orca.exe" : "orca"); if (exists(f)) return f; }
  return !win && exists(MAC_ORCA) ? MAC_ORCA : null;
}

export const subjectOf = (b, message) => {
  const said = String(message || b.request || b.marks.map((m) => m.said).filter(Boolean).at(-1) || "point shots").replace(/\s+/g, " ").trim();
  return `OpenSkydive: ${said.length > 60 ? `${said.slice(0, 59)}…` : said}`;
};

// Body of the message: an optional line from the sender, then the notes.
export function bodyOf(b, message, prefix) {
  const head = [prefix, message].filter(Boolean).map((s) => `${s.trim()}\n\n`).join("");
  return `${head}${notes(b)}\nSent by OpenSkydive point shots. Folder: ${b.dir}\n`;
}

// The bot as Orca names it: a name said aloud ("OpenSkydive") becomes the one bot whose name contains it
// ("OpenSkydive项目"), from `orca bot list`. An exact name, no match or several matches stay as given.
export function matchBot(said, listing) {
  const names = [...String(listing).matchAll(/^(?:"bot:([^"\n]+)"|bot:(\S+))/gm)].map((m) => (m[1] ?? m[2]).trim());
  const norm = (s) => s.toLowerCase().replace(/[\s_\-·]+/g, "");
  if (names.includes(said)) return said;
  const hits = names.filter((n) => norm(n).includes(norm(said)) || norm(said).includes(norm(n)));
  return hits.length === 1 ? hits[0] : said;
}

// OpenSkydive sends as itself: a service started from an Orca terminal (a test run) must not borrow that
// terminal's agent identity, or Orca treats the forward as that agent handing its own task away.
const IDENTITY = /^ORCA_(TERMINAL_HANDLE|TAB_ID|PANE_KEY|AGENT_PANE|WORKTREE_ID|WORKSPACE_ID)$/;
export const orcaEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k]) => !IDENTITY.test(k)));

const botList = (cli, run) => new Promise((ok) => run(cli, ["bot", "list"], { env: orcaEnv(), timeout: 15000, windowsHide: true, maxBuffer: 1 << 20 }, (e, out) => ok(e ? "" : String(out))));

const cliRun = (run, cli, args) => new Promise((ok, fail) => run(cli, args, { env: orcaEnv(), timeout: 30000, windowsHide: true, maxBuffer: 1 << 20 }, (e, out, err) => {
  const text = `${String(out ?? "")}${String(err ?? "")}`.trim();
  if (e) return fail(new Error(`orca: ${text.split("\n").slice(-3).join(" ") || e.message}`));
  ok(text);
}));

// The chat a forward lands in: a chat id given as `chat`, else the bot's Home Chat (`orca bot chats`).
// `orca agent send` posts into a chat as a person would and needs no Orca terminal of its own, which
// OpenSkydive (an app, not an agent in an Orca terminal) has not.
export function homeChat(listing, chat) {
  if (chat && !["home", "new"].includes(chat)) return chat.replace(/^chat:/, "");
  return /^chat:([0-9a-f-]{36})\s+Home Chat/m.exec(String(listing))?.[1] ?? null;
}

export async function sendToOrca(b, { bot, chat = "home", message, prefix, cli, run = execFile } = {}) {
  if (!bot) throw new Error("no bot: give `to` (an Orca bot's name) or set point.forward.bot in config.json");
  if (!cli) throw new Error("the orca CLI was not found: install Orca or set point.forward.orcaCli");
  const body = bodyOf(b, message, prefix);
  writeFileSync(join(b.dir, "forward.md"), body);
  const name = matchBot(bot, await botList(cli, run));
  const id = homeChat(await cliRun(run, cli, ["bot", "chats", "--bot", name]).catch(() => ""), chat);
  if (!id) throw new Error(`orca: no chat found for bot ${name}`);
  const text = `${subjectOf(b, message)}\n\n${body}`;
  const reply = await cliRun(run, cli, ["agent", "send", `orca_session_id:${id}`, "--text", text, "--json"]);
  return { target: "orca", to: `bot:${name}`, chat: id, reply: reply.slice(0, 600) };
}

const MODEL_PROMPT = "The user pointed at the screen while speaking. Each red ring marks where they pointed, numbered in order; " +
  "the words they said with each mark follow. Answer the request in the user's language.\n\n";

// Asks a model about the batch: the newest marked image (at most SHOT_WIDTH wide) and its close-up, plus
// all the words. brain() is the command bar's planner (a chat model that reads images and answers in
// words); without one, the vision provider (made for finding things, it may answer only coordinates).
export async function sendToModel(b, { brain, vision, message, encode = encodeShot } = {}) {
  const last = b.marks.at(-1);
  if (!last) throw new Error("the batch has no shots");
  const prompt = MODEL_PROMPT + (message ? `${message}\n\n` : "") + notes(b);
  const chat = brain?.() ?? null;
  let reply, to;
  if (chat) {
    const pics = [await encode(readFileSync(last.marked), SHOT_WIDTH).catch(() => null), readFileSync(last.closeup)].filter(Boolean);
    const content = [{ type: "text", text: prompt }, ...pics.map((p) => ({ type: "image_url", image_url: { url: `data:${imageSize(p)?.mime ?? "image/png"};base64,${p.toString("base64")}` } }))];
    const r = await chat.turn({ messages: [{ role: "user", content }] });
    reply = r.text; to = chat.name ?? chat.model ?? "planner";
  } else {
    if (!vision) throw new Error("no model is configured");
    const r = await vision.via((p) => p.ask(vision.frame(readFileSync(last.marked)), prompt, { maxTokens: 800 }));
    reply = r.text; to = vision.cfg?.name ?? "model";
  }
  reply = String(reply ?? "").trim();
  if (!reply) throw new Error(`${to} returned no answer`);
  return { target: "model", to, reply };
}

// The terminal a forward is typed into: a handle as given ("term_…"), else the one live, writable
// Orca terminal whose title contains the name (`orca terminal list --json`).
export function matchTerminal(said, listing) {
  const want = String(said ?? "").trim();
  if (/^term_[\w-]+$/.test(want)) return want;
  let terms = [];
  try { terms = JSON.parse(listing)?.result?.terminals ?? []; } catch { return null; }
  const norm = (s) => String(s ?? "").toLowerCase().replace(/[\s_\-·]+/g, "");
  const live = terms.filter((t) => t.connected !== false && t.writable !== false && !t.orphaned);
  const exact = live.filter((t) => norm(t.title) === norm(want));
  const hits = exact.length ? exact : live.filter((t) => norm(t.title).includes(norm(want)));
  return hits.length === 1 ? hits[0].handle : null;
}

// One line for a terminal: a terminal runs what it is given line by line, so the words and the paths
// (newest marked image, then notes.md, which lists every mark) go on a single line, then Enter.
export function terminalLine(b, message, prefix) {
  const last = b.marks.at(-1);
  const said = String(message || b.request || last?.said || "").replace(/\s+/g, " ").trim();
  const head = [prefix, said].filter(Boolean).join(" ").replace(/\s+/g, " ");
  return `${head ? `${head} ` : ""}[OpenSkydive point shots: ${b.marks.length} marked image(s), newest ${last.marked} ; notes ${b.dir}/notes.md]`;
}

export async function sendToTerminal(b, { terminal, message, prefix, cli, run = execFile } = {}) {
  if (!terminal) throw new Error("no terminal: give `to` (an Orca terminal's title or handle) or set point.forward.terminal");
  if (!cli) throw new Error("the orca CLI was not found: install Orca or set point.forward.orcaCli");
  if (!b.marks.length) throw new Error("the batch has no shots");
  const listing = /^term_/.test(terminal) ? "" : await cliRun(run, cli, ["terminal", "list", "--json"]).catch(() => "");
  const handle = matchTerminal(terminal, listing);
  if (!handle) throw new Error(`orca: no single live terminal named "${terminal}" (see orca terminal list)`);
  const reply = await cliRun(run, cli, ["terminal", "send", "--terminal", handle, "--text", terminalLine(b, message, prefix), "--enter", "--json"]);
  return { target: "terminal", to: handle, reply: reply.slice(0, 600) };
}
