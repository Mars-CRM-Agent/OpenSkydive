// What app-run.js needs from the machine, per platform: a made-up lesson document filling the screen (TextEdit on
// macOS, Word on Windows; the take "标注重点" marks it), a screenshot, the app launched for one round, and on Windows
// a recording of what the app plays (OPENSKYDIVE_VOICE_DEVICE sends it to VB-Cable; ffmpeg records the cable). On
// macOS the app writes what it plays itself (OPENSKYDIVE_SPEECH_WAV). Only this bench's own document is closed.
import { execFileSync, spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

export const LESSON = "二次函数复习（示例讲义）\n一、定义：y = ax² + bx + c，其中 a ≠ 0。\n二、图像是一条抛物线，开口方向由 a 的正负决定。\n三、对称轴是 x = -b / 2a。\n四、顶点在对称轴上。\n本节重点：开口方向、对称轴、顶点。";
const osa = (...l) => execFileSync("osascript", l.flatMap((x) => ["-e", x]), { encoding: "utf8" }).trim();
const ps = (s) => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `[Console]::OutputEncoding=[Text.Encoding]::UTF8;${s}`], { encoding: "utf8" }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const mac = {
  openDoc(dir) {
    const f = join(dir, "narration-lesson.txt"); writeFileSync(f, LESSON);
    try { osa('tell application "TextEdit" to close (every document whose name is "narration-lesson.txt") saving no'); } catch { /* none */ }
    execFileSync("open", ["-a", "TextEdit", f]);
    execFileSync("sleep", ["2"]);
    const b = osa('tell application "Finder" to get bounds of window of desktop');
    osa('tell application "TextEdit"', 'set size of text of document "narration-lesson.txt" to 40', `set bounds of (first window whose name contains "narration-lesson") to {${b}}`, "activate", "end tell");
  },
  closeDoc() { try { osa('tell application "TextEdit" to close (every document whose name is "narration-lesson.txt") saving no'); } catch { /* gone */ } },
  shot(file) { execFileSync("screencapture", ["-x", "-t", "png", file]); },
  launch({ app, env, args }) {
    const before = new Set(pids());
    execFileSync("open", ["-n", "-g", ...Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`]), app, "--args", ...args]);
    for (let i = 0; i < 40; i++) { const p = pids().find((x) => !before.has(x)); if (p) return { kill: () => { try { process.kill(p, "SIGTERM"); } catch { /* gone */ } } }; execFileSync("sleep", ["0.25"]); }
    throw new Error("the app did not start");
  },
  record() { return { stop: async () => {} }; }, // the app writes OPENSKYDIVE_SPEECH_WAV
  volume(v) { if (v === undefined) return osa("output volume of (get volume settings)"); osa(`set volume output volume ${v}`); },
};
const pids = () => { try { return execFileSync("pgrep", ["-f", "OpenSkydive.app/Contents/MacOS/OpenSkydive --voice"], { encoding: "utf8" }).trim().split("\n").filter(Boolean).map(Number); } catch { return []; } };

const psAsync = (s) => new Promise((ok) => { const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", s], { stdio: "ignore" }); p.on("exit", ok); p.on("error", ok); });
const COM = "$w=[Runtime.InteropServices.Marshal]::GetActiveObject('Word.Application');";
const win = {
  openDoc() {
    const t = Buffer.from(LESSON, "utf8").toString("base64");
    ps(`$w=New-Object -ComObject Word.Application;$w.Visible=$true;$d=$w.Documents.Add();$d.Content.Text=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${t}'));$d.Content.Font.Size=30;$w.WindowState=1;$w.Activate()`);
  },
  closeDoc() { try { ps(`${COM}foreach($d in @($w.Documents)){ if($d.Content.Text.StartsWith('二次函数复习（示例讲义）')){ $d.Close(0) } }; if($w.Documents.Count -eq 0){ $w.Quit() }`); } catch { /* gone */ } },
  // Not execFileSync: this PowerShell run blocked the loop 2-4.5 s, holding the proxy's /voice/stream bytes (proxy.js),
  // and Mars Voice stopped a burst on "no audio" (ROG loop probe, 2026-12-29). Resolves once the file is written.
  shot(file) { return psAsync(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing;$b=[Windows.Forms.SystemInformation]::VirtualScreen;$i=New-Object Drawing.Bitmap $b.Width,$b.Height;$g=[Drawing.Graphics]::FromImage($i);$g.CopyFromScreen($b.Left,$b.Top,0,0,$i.Size);$i.Save('${file}',[Drawing.Imaging.ImageFormat]::Png)`); },
  launch({ app, env, args }) {
    const p = spawn(app, args, { env: { ...process.env, ...env }, detached: true, stdio: "ignore" });
    return { kill: () => { try { execFileSync("taskkill", ["/F", "/T", "/PID", String(p.pid)], { stdio: "ignore" }); } catch { /* gone */ } } };
  },
  record(file, device = "CABLE Output (VB-Audio Virtual Cable)") {
    const p = spawn(process.env.OSD_FFMPEG || "ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "dshow", "-i", `audio=${device}`, "-ac", "1", "-ar", "24000", file], { stdio: ["pipe", "ignore", "ignore"] });
    return { stop: async () => { try { p.stdin.write("q"); } catch { /* gone */ } await sleep(1500); try { p.kill(); } catch { /* gone */ } } };
  },
  volume() { return null; },
};

export const host = process.platform === "win32" ? win : mac;
