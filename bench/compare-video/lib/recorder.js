// Screen recording of one region of the main display, as a constant-30-fps HEVC file encoded by
// VideoToolbox (no CPU encoder anywhere in the harness).
//
// Default backend "sck": macOS's own `screencapture -v -R` (ScreenCaptureKit; its H.264 encode is
// the system's hardware encoder) records the region with the pointer and clicks; on stop the raw
// file is re-encoded once with hevc_videotoolbox at 30 fps, with the privacy masks filled black,
// and the raw file is deleted. Backend "avfoundation" (COMPARE_RECORDER=avfoundation) is ffmpeg's
// AVFoundation screen input; it froze for the whole take once Skydive's helper started (measured
// 2026-12-17), which is why it is not the default.
//
// Sync: `startWall` is the wall-clock time of the first frame. sck: the moment screencapture was
// started plus its start-up time (a pointer-move marker measured 0.20-0.31 s; 0.25 s is used). The
// stop time minus the duration is not used: on a screen that stays still for minutes
// ScreenCaptureKit stops delivering frames and the file ends early (measured 2026-12-17).
// avfoundation: the smallest now - out_time over ffmpeg's -progress reports.
//
// Ending: screencapture runs under lib/capture-guard.js, which stops it (SIGINT, so the video is kept) when this
// recorder asks, when the take dies without asking, or after maxSeconds, and then checks that replayd no longer
// writes the recording. A recording replayd still writes fails the take with the file's path (2026-12-23: a take
// that got no video left replayd writing its recording for 24 h).
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { run } from "./sh.js";

const SCK_STARTUP_MS = 250;
const GUARD = fileURLToPath(new URL("./capture-guard.js", import.meta.url));
// The guard's own stop steps take up to 25 s and its replayd check 10 s more.
const GUARD_EXIT_MS = 60000;
const even = (v, scale) => Math.round(v * scale / 2) * 2;

export class Recorder {
  // crop: {x, y, w, h} in points on the main display; scale: pixels per point; masks: rectangles in
  // points relative to crop, filled black in every frame (personal text found by privacyMasks()).
  // maxSeconds: the guard stops the recording after this long whatever happens (the take's timeout plus its
  // setup and tail). screencapture, extraArgs, guard: the recorder command and the guard script (tests use fakes; COMPARE_SCK_ARGS adds
  // arguments, e.g. "-V 600", with which SIGINT ends screencapture without a video, to test a stop that fails).
  constructor({ file, crop, scale = 2, fps = 30, bitrate = "16M", masks = [], backend = process.env.COMPARE_RECORDER || "sck",
    maxSeconds = 600, screencapture = "screencapture", extraArgs = (process.env.COMPARE_SCK_ARGS || "").split(" ").filter(Boolean), guard = GUARD }) {
    Object.assign(this, { file, crop, scale, fps, bitrate, masks, backend, maxSeconds, screencapture, extraArgs, guardScript: guard });
    this.startWall = Infinity;
    this.log = "";
  }

  boxes() {
    return this.masks.map((m) => `drawbox=x=${even(m.x, this.scale)}:y=${even(m.y, this.scale)}:w=${even(m.w, this.scale)}:h=${even(m.h, this.scale)}:color=black:t=fill`);
  }

  spawn(cmd, args, opts = {}) {
    this.proc = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"], ...opts });
    this.out = "";
    if (opts.detached) this.proc.stdout.on("data", (d) => { this.out = (this.out + d).slice(-20000); });
    this.proc.stderr.on("data", (d) => { this.log = (this.log + d).slice(-4000); });
    this.exited = new Promise((ok) => this.proc.on("exit", (code, sig) => ok({ code, sig })));
  }

  async start() {
    const c = this.crop;
    if (this.backend === "sck") {
      this.raw = this.file.replace(/(\.\w+)?$/, ".raw.mov");
      this.spawn(process.execPath, [this.guardScript, String(process.pid), String(this.maxSeconds), "--",
        this.screencapture, "-x", "-v", "-C", "-k", ...this.extraArgs, `-R${c.x},${c.y},${c.w},${c.h}`, this.raw], { detached: true });
      // The guard says when it started screencapture; ScreenCaptureKit needs a moment after that. A recorder
      // that died at once reports it below.
      const started = await new Promise((ok) => {
        const seen = () => { const m = /capture-guard: started (\d+)/.exec(this.log); return m && Number(m[1]); };
        const t = setInterval(() => { const at = seen(); if (at) { clearInterval(t); ok(at); } }, 20);
        this.exited.then(() => { clearInterval(t); ok(seen()); });
      });
      this.startWall = (started || Date.now()) + SCK_STARTUP_MS;
      const early = await Promise.race([this.exited, new Promise((ok) => setTimeout(() => ok(null), 800))]);
      if (early) throw new Error(`recorder: screencapture exited ${early.code}: ${this.log.trim().slice(-300)}`);
      return this;
    }
    this.spawn("ffmpeg", ["-hide_banner", "-nostats", "-loglevel", "error",
      "-f", "avfoundation", "-capture_cursor", "1", "-capture_mouse_clicks", "1", "-framerate", String(this.fps), "-i", "Capture screen 0:none",
      "-vf", [`crop=${even(c.w, this.scale)}:${even(c.h, this.scale)}:${even(c.x, this.scale)}:${even(c.y, this.scale)}`, ...this.boxes()].join(","),
      "-fps_mode", "cfr", "-r", String(this.fps), "-c:v", "hevc_videotoolbox", "-b:v", this.bitrate, "-tag:v", "hvc1",
      "-progress", "pipe:1", "-stats_period", "0.1", "-y", this.file]);
    return new Promise((ok, fail) => {
      let buf = "";
      const timer = setTimeout(() => fail(new Error(`recorder: no frames after 15 s: ${this.log.trim().slice(-300)}`)), 15000);
      this.proc.stdout.on("data", (d) => {
        const now = Date.now();
        buf += d;
        const lines = buf.split("\n");
        buf = lines.pop();
        for (const l of lines) {
          const m = /^out_time_us=(\d+)/.exec(l);
          if (!m || Number(m[1]) <= 0) continue;
          this.startWall = Math.min(this.startWall, now - Number(m[1]) / 1000);
          clearTimeout(timer);
          ok(this);
        }
      });
      this.exited.then(({ code }) => { clearTimeout(timer); fail(new Error(`recorder: ffmpeg exited ${code}: ${this.log.trim().slice(-300)}`)); });
    });
  }

  // Stops (screencapture through its guard; ffmpeg on its own `q`), then finishes the file.
  async stop() {
    await this.end();
    return this.complete();
  }

  // Ends the capture only: nothing after this is recorded. The transcode is `complete`, which a take runs after
  // the device and screen are restored, so a long transcode never keeps the test machine changed.
  async end() {
    if (!this.proc || this.ended) return;
    this.ended = true;
    if (this.backend === "sck") return this.endSck();
    if (this.proc.exitCode === null) {
      try { this.proc.stdin.write("q"); this.proc.stdin.end(); } catch { /* closing */ }
      const waited = (ms) => Promise.race([this.exited, new Promise((ok) => setTimeout(() => ok(null), ms))]);
      if (!(await waited(15000))) { this.proc.kill("SIGINT"); if (!(await waited(5000))) this.proc.kill("SIGKILL"); }
      await this.exited;
    }
  }

  // Transcodes what `end` left (ScreenCaptureKit only; avfoundation's ffmpeg wrote the file itself), then reports it.
  async complete() {
    const pending = this.pending;
    this.pending = null;
    if (pending) await this.finish(pending.stopAt, pending.how);
    return this.result();
  }

  // Asks the guard to stop screencapture, reads its report, and fails on a recording replayd still writes.
  async endSck() {
    const stopAt = Date.now();
    if (this.proc.exitCode === null && this.proc.signalCode === null) this.proc.kill("SIGINT");
    let timer;
    const exit = await Promise.race([this.exited, new Promise((ok) => { timer = setTimeout(() => ok(null), GUARD_EXIT_MS); })]);
    clearTimeout(timer);
    if (!exit) {
      this.proc.kill("SIGKILL");
      throw new Error(`recorder: the capture guard did not exit within ${GUARD_EXIT_MS / 1000} s: ${this.log.trim().slice(-300)}`);
    }
    let report = null;
    try { report = JSON.parse(this.out.trim().split("\n").pop()); } catch { /* no report */ }
    this.guard = report;
    if (!report) throw new Error(`recorder: the capture guard ended without a report (exit ${exit.code ?? exit.sig}): ${this.log.trim().slice(-300)}`);
    const how = `screencapture ${report.signal ? `killed by ${report.signal}` : `exited ${report.code}`}, ${report.reason}`;
    if (report.leaked.length) {
      throw new Error(`recorder: replayd is still writing this take's recording after ${how}: ${report.leaked.join(", ")} (replayd left running; other recordings use it)`);
    }
    this.pending = { stopAt, how };
  }

  // Raw ScreenCaptureKit file -> constant 30 fps HEVC with the masks, on VideoToolbox.
  async finish(stopAt, how = "") {
    const dur = Number(await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", this.raw]).catch(() => 0));
    if (!dur) throw new Error(`recorder: no video from screencapture (${how}): ${this.log.trim().slice(-300)}`);
    this.short_s = +((stopAt - this.startWall) / 1000 - dur).toFixed(2); // seconds missing at the end
    await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-hwaccel", "videotoolbox", "-i", this.raw,
      "-vf", [`fps=${this.fps}`, `scale=${even(this.crop.w, this.scale)}:${even(this.crop.h, this.scale)}`, ...this.boxes(), "format=nv12"].join(","),
      "-c:v", "hevc_videotoolbox", "-b:v", this.bitrate, "-tag:v", "hvc1", "-y", this.file], { timeout: 1800000 });
    rmSync(this.raw, { force: true });
  }

  async result() {
    const probe = await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,nb_frames,codec_name:format=duration",
      "-of", "json", this.file]).then(JSON.parse).catch(() => null);
    const s = probe?.streams?.[0];
    return { file: this.file, startWall: this.startWall, backend: this.backend, short_s: this.short_s, replayd_files: this.guard?.files, codec: s?.codec_name, width: s?.width, height: s?.height,
      frames: Number(s?.nb_frames) || null, duration: Number(probe?.format?.duration) || null };
  }
}
