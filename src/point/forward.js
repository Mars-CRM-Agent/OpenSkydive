// Forwarding a batch of point shots (docs/point-shots.md):
//   orca   to a bot in Orca, with the orca CLI: `orca orchestration send --to bot:<name> --type handoff`.
//          The body is the batch's notes.md (words first, then each mark's absolute image paths), which
//          a bot on the same computer opens; the CLI takes files only on a bot's own items.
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

// The orca CLI: the configured path, then PATH, then the macOS app bundle.
export function orcaCli(cfg = {}, env = process.env, exists = existsSync) {
  if (cfg.orcaCli) return cfg.orcaCli;
  const sep = process.platform === "win32" ? ";" : ":";
  const names = process.platform === "win32" ? ["orca.cmd", "orca.exe"] : ["orca"];
  const dirs = String(env.PATH ?? "").split(sep).filter(Boolean)
    .concat(process.platform === "win32" ? [] : [join(homedir(), ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin"]);
  for (const d of dirs) for (const n of names) if (exists(join(d, n))) return join(d, n);
  return exists(MAC_ORCA) ? MAC_ORCA : null;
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

export function sendToOrca(b, { bot, chat = "new", message, prefix, cli, run = execFile } = {}) {
  if (!bot) return Promise.reject(new Error("no bot: give `to` (an Orca bot's name) or set point.forward.bot in config.json"));
  if (!cli) return Promise.reject(new Error("the orca CLI was not found: install Orca or set point.forward.orcaCli"));
  const file = join(b.dir, "forward.md");
  writeFileSync(file, bodyOf(b, message, prefix));
  return botList(cli, run).then((listing) => send(b, { bot: matchBot(bot, listing), chat, message, file, cli, run }));
}

function send(b, { bot, chat, message, file, cli, run }) {
  const args = ["orchestration", "send", "--to", `bot:${bot}`, "--type", "handoff", "--subject", subjectOf(b, message), "--body-file", file];
  if (chat && chat !== "home") args.push("--chat", chat);
  return new Promise((ok, fail) => run(cli, args, { env: orcaEnv(), timeout: 30000, windowsHide: true, maxBuffer: 1 << 20 }, (e, out, err) => {
    const text = `${String(out ?? "")}${String(err ?? "")}`.trim();
    if (e) return fail(new Error(`orca: ${text.split("\n").slice(-3).join(" ") || e.message}`));
    ok({ target: "orca", to: `bot:${bot}`, chat: chat || "home", reply: text.slice(0, 600) });
  }));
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
