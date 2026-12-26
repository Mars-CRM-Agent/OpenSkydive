// What run.js needs from a Mac: the app started in voice mode against the bench's proxy, the user's words played on a
// second speaker (not the one the computer's voice uses, so echo cancellation never has them as reference), and the
// room microphone recorded for the record. Devices are found by name in ffmpeg's lists.
import { execFileSync, spawn, spawnSync } from "node:child_process";

const FFMPEG = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"].find((f) => { try { execFileSync(f, ["-version"]); return true; } catch { return false; } }) ?? "ffmpeg";

// ffmpeg prints device lists on stderr, whether it exits 0 (audiotoolbox) or not (avfoundation).
const listed = (args) => String(spawnSync(FFMPEG, ["-hide_banner", ...args], { encoding: "utf8" }).stderr ?? "");

/** Index of a CoreAudio output device by name for ffmpeg's audiotoolbox muxer. */
export function outputIndex(name) {
  const text = listed(["-f", "lavfi", "-i", "anullsrc", "-t", "0.05", "-f", "audiotoolbox", "-list_devices", "true", "-"]);
  const m = text.split("\n").map((l) => /\[(\d+)\]\s+(.+?),\s/.exec(l)).find((x) => x && x[2].trim() === name);
  if (!m) throw new Error(`no output device "${name}"`);
  return Number(m[1]);
}

/** Index of an AVFoundation input device by name. */
export function inputIndex(name) {
  const text = listed(["-f", "avfoundation", "-list_devices", "true", "-i", ""]);
  const audio = text.slice(text.indexOf("audio devices"));
  const m = audio.split("\n").map((l) => /\[(\d+)\]\s+(.+?)(?:\s+\[uid|$)/.exec(l)).find((x) => x && x[2].trim() === name);
  if (!m) throw new Error(`no input device "${name}"`);
  return Number(m[1]);
}

/** Plays a WAV on output device `index`, resolving when it ends. `gainDb` raises or lowers it. */
export function play(file, index, gainDb = 0) {
  return new Promise((ok) => {
    const p = spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", "-re", "-i", file, "-af", `volume=${gainDb}dB`, "-f", "audiotoolbox", "-audio_device_index", String(index), "-"], { stdio: "ignore" });
    p.on("exit", () => ok());
  });
}

/** Records input device `index` to a 16 kHz mono WAV until the returned stop() is called. */
export function record(index, file) {
  const p = spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", "-f", "avfoundation", "-i", `:${index}`, "-ac", "1", "-ar", "16000", file], { stdio: ["pipe", "ignore", "inherit"] });
  return () => new Promise((ok) => { p.on("exit", () => ok()); p.stdin.write("q"); setTimeout(() => p.kill("SIGINT"), 3000); });
}

/**
 * Starts the app in continuous voice mode against `port`. `prefs` become launch arguments (-key value): they apply to
 * this process only, never to the stored settings. Returns its pid.
 */
export function startApp(app, { port, env = {}, prefs = {} }) {
  const before = pidsOf(app);
  const envArgs = Object.entries({ OPENSKYDIVE_PORT: String(port), ...env }).flatMap(([k, v]) => ["--env", `${k}=${v}`]);
  const prefArgs = Object.entries(prefs).flatMap(([k, v]) => [`-${k}`, String(v)]);
  execFileSync("open", ["-n", "-g", "-a", app, ...envArgs, "--args", "--voice", ...prefArgs]);
  for (let i = 0; i < 50; i++) {
    const now = pidsOf(app).filter((p) => !before.includes(p));
    if (now.length) return now[0];
    execFileSync("sleep", ["0.2"]);
  }
  throw new Error("the app did not start");
}

export function stopApp(pid) { try { process.kill(pid, "SIGTERM"); } catch { /* gone */ } }

// pgrep, not ps: a full process list on a busy test Mac passes a megabyte.
export function pidsOf(app) {
  const r = spawnSync("pgrep", ["-f", `${app.replace(/\/$/, "")}/Contents/MacOS/`], { encoding: "utf8" });
  return String(r.stdout ?? "").split("\n").filter(Boolean).map(Number);
}

/** The second speaker for the user's words (ECHO_USER_SPEAKER, default the MacBook's own). */
export const userSpeaker = () => outputIndex(process.env.ECHO_USER_SPEAKER || "MacBook Pro Speakers");
/** The microphone the app listens on, recorded for the record (ECHO_MIC, default the Studio Display's). */
export const micIndex = () => inputIndex(process.env.ECHO_MIC || "Studio Display Microphone");

/** The computer's voice must play on the default output and the app must listen on ECHO_MIC: refuse otherwise. */
export function preflight() {
  const now = (t) => { try { return execFileSync("SwitchAudioSource", ["-c", "-t", t]).toString().trim(); } catch { return "?"; } };
  const want = { output: process.env.ECHO_AI_SPEAKER || "Studio Display Speakers", input: process.env.ECHO_MIC || "Studio Display Microphone" };
  for (const t of ["output", "input"]) if (now(t) !== want[t]) throw new Error(`default ${t} is "${now(t)}", the bench needs "${want[t]}"`);
  return want;
}

export function isRunning(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }
