// Speaks every line of cases.js once with Gemini speech (gemini-api tts, 24 kHz mono WAV) into --out: the computer's
// lines in its default voice (Kore), the user's in another (Puck). Lines already made are kept, so a rerun only adds
// what changed. Writes clips.json: {text -> file} per role.
//   node bench/voice-echo/make-clips.js --out <dir>
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RESULTS, CONFIRMS, BARGE, REPEATS, ASR } from "./cases.js";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const out = arg("out");
if (!out) throw new Error("--out <dir> is required");
mkdirSync(out, { recursive: true });

const ai = new Set([...RESULTS, ...CONFIRMS.map((c) => c.ask)]);
const user = new Set([...CONFIRMS.map((c) => c.reply), ...BARGE.map((b) => b.user), ...REPEATS.map((r) => r.user), ...ASR]);
const clips = { ai: {}, user: {} };

function speak(text, voice, role) {
  const file = join(out, `${role}-${createHash("sha1").update(`${voice}:${text}`).digest("hex").slice(0, 10)}.wav`);
  if (!existsSync(file)) {
    const style = role === "ai" ? "a calm assistant reporting a result, natural pace" : "a person talking to their computer, casual";
    execFileSync("gemini-api", ["tts", text, "--voice", voice, "--style", style, "--out", file], { stdio: ["ignore", "ignore", "inherit"] });
  }
  clips[role][text] = file.split("/").pop();
}

for (const t of ai) speak(t, "Kore", "ai");
for (const t of user) speak(t, "Puck", "user");
writeFileSync(join(out, "clips.json"), JSON.stringify(clips, null, 2));
console.log(`${Object.keys(clips.ai).length} computer lines, ${Object.keys(clips.user).length} user lines in ${out}`);
