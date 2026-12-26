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

/**
 * Plays a WAV on output device `index`, resolving when it ends. `gainDb` raises or lowers it. An index of the form
 * {host, device} plays on another Mac over ssh (play.js there, with the same clips directory under its home).
 */
export function play(file, index, gainDb = 0) {
  return new Promise((ok) => {
    if (typeof index === "object") {
      const rel = file.slice(file.indexOf("/osd-echo-bench/") + 1);
      const p = spawn("ssh", [...SSH, index.host, `node osd-echo-bench/bench/play.js ${JSON.stringify(rel)} ${JSON.stringify(index.device)} ${gainDb}`], { stdio: "ignore" });
      return p.on("exit", () => ok());
    }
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

// One shared ssh connection, so a remote clip starts within a few tens of ms.
const SSH = ["-o", "ControlMaster=auto", "-o", "ControlPath=/tmp/echo-bench-%r@%h", "-o", "ControlPersist=900", "-o", "BatchMode=yes"];

/**
 * The second speaker for the user's words (ECHO_USER_SPEAKER, default the MacBook's own); "<ssh host>:<device>" plays
 * on another Mac in the same room, for a Mac whose only speaker carries the computer's voice.
 */
export function userSpeaker() {
  const spec = process.env.ECHO_USER_SPEAKER || "MacBook Pro Speakers";
  const at = spec.indexOf(":");
  if (at < 0) return outputIndex(spec);
  const remote = { host: spec.slice(0, at), device: spec.slice(at + 1) };
  execFileSync("ssh", [...SSH, remote.host, "true"]); // opens the shared connection; fails early when unreachable
  return remote;
}
/** The microphone the app listens on, recorded for the record (ECHO_MIC, default the Studio Display's). */
export const micIndex = () => inputIndex(process.env.ECHO_MIC || "Studio Display Microphone");

const SAS = ["/opt/homebrew/bin/SwitchAudioSource", "/usr/local/bin/SwitchAudioSource"].find((f) => { try { execFileSync(f, ["-c"]); return true; } catch { return false; } }) ?? "SwitchAudioSource";
const current = (t) => { try { return execFileSync(SAS, ["-c", "-t", t]).toString().trim(); } catch { return "?"; } };
let before = null;

/**
 * The computer's voice must play on the default output (ECHO_AI_SPEAKER) and the app must listen on ECHO_MIC.
 * With ECHO_SET_DEFAULTS=1 they are set here and put back by restore(); otherwise a mismatch is refused.
 */
export function preflight() {
  const want = { output: process.env.ECHO_AI_SPEAKER || "Studio Display Speakers", input: process.env.ECHO_MIC || "Studio Display Microphone" };
  if (process.env.ECHO_SET_DEFAULTS === "1") {
    before = { output: current("output"), input: current("input") };
    for (const t of ["output", "input"]) execFileSync(SAS, ["-t", t, "-s", want[t]]);
  }
  for (const t of ["output", "input"]) if (current(t) !== want[t]) throw new Error(`default ${t} is "${current(t)}", the bench needs "${want[t]}"`);
  return { ...want, userSpeaker: process.env.ECHO_USER_SPEAKER || "MacBook Pro Speakers" };
}

/** Puts back the default devices preflight() changed. */
export function restore() {
  if (!before) return;
  for (const t of ["output", "input"]) try { execFileSync(SAS, ["-t", t, "-s", before[t]]); } catch { /* left as is */ }
  before = null;
}

export function isRunning(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }
