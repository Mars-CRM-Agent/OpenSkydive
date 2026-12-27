// What run.js needs from Windows: the app started in voice mode against the bench's proxy with its own settings
// (OPENSKYDIVE_LOG_DIR holds its app-settings.json, so the installed copy's settings are never touched), and the
// user's words played on a second output device by a resident PowerShell player (winmm waveOut by device name).
// The app's voice plays on the default output, which the echo cancellation takes as its reference.
// Run it in the logged-in desktop session (an interactive scheduled task): an app started from an SSH session has no
// desktop and exits at once ("the app is no longer running" on trial 1).
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
let player = null, pending = null, buffer = "";

function ensurePlayer() {
  if (player) return player;
  player = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(here, "play-win.ps1")], { stdio: ["pipe", "pipe", "inherit"] });
  player.stdout.on("data", (d) => {
    buffer += d;
    for (let i; (i = buffer.indexOf("\n")) >= 0;) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 1);
      if (line === "ready") continue;
      if (line && pending) { const p = pending; pending = null; p(line); }
    }
  });
  return player;
}

const ask = (cmd) => new Promise((ok) => { pending = ok; ensurePlayer().stdin.write(`${cmd}\n`); });

/** The second output device for the user's words (ECHO_USER_SPEAKER: part of its name). */
export const userSpeaker = () => (process.env.ECHO_USER_SPEAKER === "none" ? "" : process.env.ECHO_USER_SPEAKER || "");

/** Plays a WAV on the output device whose name holds `device`, resolving when it ends. */
export async function play(file, device, gainDb = 0) {
  const r = await ask(`play\t${file}\t${device}\t${Math.pow(10, gainDb / 20)}`);
  if (!r.startsWith("ok")) throw new Error(`player: ${r}`);
}

/** No separate recording on Windows: the app's voice log and the proxy's log are the record. */
export const micIndex = () => null;
export const record = () => async () => {};

const roomPs = (...a) => execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(here, "room-win.ps1"), ...a]).toString().trim();
let room = null, inputBefore = null;

/**
 * Another running copy in this session would take the launch (the single-instance lock is per session): refuse, never
 * close someone else's. ECHO_USER_SPEAKER=none: no second speaker, only trials without the user (--sets results).
 * ECHO_ROOM on a PC with no room (room-win.ps1): "<delay ms>,<echo dB>,<reverb>,<wobble ms>,<clip>" makes CABLE Output
 * the default input and runs the simulated room; "replay" only switches the input (run.js --replay plays a Mac's
 * microphone into the cable). restore() stops the room and puts the input back.
 */
export function preflight() {
  const out = execFileSync("powershell", ["-NoProfile", "-Command", "$s = (Get-Process -Id $PID).SessionId; (Get-Process OpenSkydive -ErrorAction SilentlyContinue | Where-Object SessionId -eq $s | ForEach-Object { $_.Path }) -join ';'"]).toString().trim();
  if (out) throw new Error(`OpenSkydive is already running (${out}): the bench needs the only copy`);
  if (!userSpeaker() && process.env.ECHO_USER_SPEAKER !== "none") throw new Error("set ECHO_USER_SPEAKER to part of the second output device's name");
  const spec = process.env.ECHO_ROOM;
  if (spec) {
    inputBefore = roomPs("-Mode", "defaults").split(/\r?\n/)[1];
    roomPs("-Mode", "set-input");
    if (spec !== "replay") {
      const [delay, db, reverb, wobble, clip] = spec.split(",").map(Number);
      room = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(here, "room-win.ps1"), "-Mode", "run", "-DelayMs", String(delay), "-EchoDb", String(db), "-Reverb", String(reverb ?? 0.3), "-WobbleMs", String(wobble || 0), "-Clip", String(clip || 0)], { stdio: ["pipe", "inherit", "inherit"] });
    }
  }
  return { userSpeaker: userSpeaker(), output: "default", room: spec ?? null, inputBefore };
}

/** Stops the simulated room and puts the default input back. */
export function restore() {
  if (room) { room.stdin.end(); room = null; }
  if (inputBefore) { try { roomPs("-Mode", "set-input", "-Id", inputBefore); } catch { /* left as is */ } inputBefore = null; }
}

/** Starts the app in voice mode as a side-by-side instance (it never forwards to another OpenSkydive and quits); `prefs` go into its own app-settings.json under env.OPENSKYDIVE_LOG_DIR. */
export function startApp(app, { port, env = {}, prefs = {} }) {
  const state = env.OPENSKYDIVE_LOG_DIR || join(process.env.TEMP, "osd-echo-state");
  mkdirSync(state, { recursive: true });
  const file = join(state, "app-settings.json");
  const installed = join(process.env.LOCALAPPDATA, "OpenSkydive", "app-settings.json");
  const base = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : existsSync(installed) ? JSON.parse(readFileSync(installed, "utf8")) : {};
  const map = { speechEngine: "SpeechEngine", speakReplies: "SpeakReplies", voiceVolume: "VoiceVolume" };
  for (const [k, v] of Object.entries(prefs)) if (map[k]) base[map[k]] = k === "speakReplies" ? Boolean(Number(v)) : v;
  writeFileSync(file, JSON.stringify(base, null, 2));
  const p = spawn(app, ["--show", "voice-mode", "--allow-multiple"], { detached: true, stdio: "ignore", env: { ...process.env, ...env, OPENSKYDIVE_LOG_DIR: state, OPENSKYDIVE_PORT: String(port) } });
  p.unref();
  return p.pid;
}

export function stopApp(pid) { try { execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" }); } catch { /* gone */ } }

export function isRunning(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }
