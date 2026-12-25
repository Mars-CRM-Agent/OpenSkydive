// What bench/screen-draw/live.js does differently on macOS and Windows: find the service, list the apps with windows,
// read the front app, start and stop the app's test copy, record the screen and keep a still.
// macOS: lsappinfo (no Automation grant), ffmpeg AVFoundation + hevc_videotoolbox (a 5K display is wider than H.264 allows; `screencapture -v` hangs on the
// test Macs, 2026-12-23), screencapture for stills. Windows: PowerShell, ffmpeg gdigrab + h264_nvenc (ddagrab shows
// the WinUI bar black on the ROG, 2026-12-21; FFMPEG names the binary), run in the signed-in desktop session.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { macArgs, quietEnv } from "../quiet.js"; // the test copy speaks into a file, not the room

const sh = (cmd, args) => { try { return execFileSync(cmd, args, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return ""; } };
const ps = (script) => sh("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script]);
const win = process.platform === "win32";
const FFMPEG = process.env.FFMPEG || "ffmpeg";

function stopper(p, file) {
  return { file, stop: () => new Promise((ok) => { if (p.exitCode != null) return ok(); p.on("exit", ok); p.stdin.end("q"); setTimeout(() => p.kill(), 8000); }) };
}

const mac = {
  servicePid: (port) => sh("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"]).split("\n")[0],
  apps: () => new Set(sh("lsappinfo", ["list"]).split(/\n\s*\d+\) "/).filter((b) => /type="Foreground"/.test(b))
    .map((b) => b.match(/bundleID="([^"]+)"/)?.[1]).filter(Boolean)),
  front: () => sh("lsappinfo", ["info", "-only", "bundleid", sh("lsappinfo", ["front"])]).match(/="([^"]+)"/)?.[1] ?? "",
  self: "fun.brezza.openskydive.app",
  recorder(file) {
    // -list_devices exits 1 after listing, so its output is read whatever the exit code.
    const screen = (spawnSync(FFMPEG, ["-hide_banner", "-f", "avfoundation", "-list_devices", "true", "-i", ""]).stderr?.toString() ?? "").match(/\[(\d+)\] Capture screen 0/)?.[1];
    if (screen == null) return null;
    return stopper(spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", "-f", "avfoundation", "-capture_cursor", "1", "-framerate", "15",
      "-pixel_format", "nv12", "-i", `${screen}:none`, "-t", "150", "-c:v", "hevc_videotoolbox", "-b:v", "12M", "-tag:v", "hvc1", file], { stdio: ["pipe", "ignore", "inherit"] }), file);
  },
  shoot: (file) => sh("screencapture", ["-x", "-m", file]),
  launch({ app, port, clip, speechWav }) {
    const env = { OPENSKYDIVE_PORT: String(port), OPENSKYDIVE_VOICE_FILE: clip, ...quietEnv(speechWav) };
    execFileSync("open", ["-n", "-g", ...Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`]), app, "--args", "--voice", "-speechEngine", "mars", ...macArgs()]);
    return () => {
      for (const pid of sh("pgrep", ["-f", `${app}/Contents/MacOS/OpenSkydive`]).split("\n").filter(Boolean)) {
        if (sh("ps", ["-o", "command=", "-p", pid]).includes("--voice")) sh("kill", [pid]);
      }
    };
  },
};

const windows = {
  servicePid: (port) => ps(`(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess`),
  apps: () => new Set(ps("Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { $_.ProcessName }").split(/\r?\n/).filter(Boolean)),
  front: () => ps(`Add-Type -Namespace W -Name F -MemberDefinition '[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(System.IntPtr h, out int p);'
$p = 0; [void][W.F]::GetWindowThreadProcessId([W.F]::GetForegroundWindow(), [ref]$p); (Get-Process -Id $p).ProcessName`),
  self: "OpenSkydive",
  recorder: (file) => stopper(spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", "-f", "gdigrab", "-framerate", "15", "-draw_mouse", "1", "-i", "desktop",
    "-t", "150", "-c:v", "h264_nvenc", "-preset", "p5", "-rc", "constqp", "-qp", "22", "-pix_fmt", "yuv420p", file], { stdio: ["pipe", "ignore", "inherit"] }), file),
  shoot: (file) => sh(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", "-f", "gdigrab", "-i", "desktop", "-frames:v", "1", file]),
  launch({ app, port, clip, stateDir }) { // its voice goes to VB-Cable (quiet.js); the service log keeps the words
    const p = spawn(app, ["--allow-multiple", "--show", "voice"], {
      detached: true, stdio: "ignore", env: { ...process.env, OPENSKYDIVE_PORT: String(port), OPENSKYDIVE_VOICE_FILE: clip, OPENSKYDIVE_LOG_DIR: stateDir, ...quietEnv() },
    });
    p.unref();
    return () => sh("taskkill", ["/PID", String(p.pid), "/T", "/F"]);
  },
};

export const host = win ? windows : mac;
