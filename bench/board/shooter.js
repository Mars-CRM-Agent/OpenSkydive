// Headless Chrome screenshots for the board benches. One background instance per run, driven over CDP, so a run
// of many takes opens no browser window and no Dock icon per image. CHROME_PATH names the browser binary (a
// headless build is best); otherwise chrome-headless-shell on PATH.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const onPath = (name) => { try { return execFileSync("/usr/bin/which", [name], { encoding: "utf8" }).trim() || null; } catch { return null; } };
const found = process.env.CHROME_PATH || onPath("chrome-headless-shell");
export const CHROME = found ?? "chrome-headless-shell";
const need = () => { if (!found) throw new Error("set CHROME_PATH to a headless Chrome binary (or put chrome-headless-shell on PATH)"); };

// Reuse one background headless Chrome over CDP for all takes in a run instead of spawning Chrome per image.
export async function openShooter(profileDir) {
  need();
  rmSync(profileDir, { recursive: true, force: true });
  mkdirSync(profileDir, { recursive: true });
  const child = spawn(CHROME, [
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
    "--allow-file-access-from-files", "--remote-debugging-port=0", `--user-data-dir=${profileDir}`, "about:blank",
  ], { stdio: "ignore" });
  const portFile = join(profileDir, "DevToolsActivePort");
  let wsUrl = null;
  for (let i = 0; i < 150 && child.exitCode === null; i++) {
    if (existsSync(portFile)) {
      const lines = readFileSync(portFile, "utf8").trim().split(/\r?\n/);
      if (lines[0] && lines[1]) { wsUrl = `ws://127.0.0.1:${lines[0].trim()}${lines[1].trim()}`; break; }
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!wsUrl) { child.kill("SIGTERM"); throw new Error("headless chrome did not expose DevToolsActivePort"); }
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.addEventListener("open", res, { once: true }); ws.addEventListener("error", rej, { once: true }); });
  let nextId = 1;
  const pending = new Map();
  const waiters = [];
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error))); else res(msg.result);
    } else if (msg.method) {
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].match(msg)) { const w = waiters.splice(i, 1)[0]; w.res(msg); }
      }
    }
  });
  const send = (method, params = {}, sessionId = undefined) => new Promise((res, rej) => {
    const id = nextId++; pending.set(id, { res, rej });
    ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
  });
  const waitEvent = (method, sessionId, ms = 15000) => new Promise((res, rej) => {
    const timer = setTimeout(() => { const idx = waiters.findIndex((w) => w.res === done); if (idx >= 0) waiters.splice(idx, 1); rej(new Error(`timeout ${method}`)); }, ms);
    const done = (msg) => { clearTimeout(timer); res(msg); };
    waiters.push({ match: (m) => m.method === method && (!sessionId || m.sessionId === sessionId), res: done });
  });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  await send("Page.enable", {}, sessionId);
  return {
    async shoot(htmlPath, shotPath, width, height) {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }, sessionId);
      const loaded = waitEvent("Page.loadEventFired", sessionId);
      await send("Page.navigate", { url: `file://${htmlPath}` }, sessionId);
      await loaded;
      const { data } = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }, sessionId);
      writeFileSync(shotPath, Buffer.from(data, "base64"));
    },
    async close() {
      try { ws.close(); } catch {}
      if (child.exitCode === null) {
        const exited = new Promise((r) => child.once("exit", r));
        try { child.kill("SIGTERM"); } catch {}
        await Promise.race([exited, new Promise((r) => setTimeout(r, 2000))]);
        if (child.exitCode === null) { try { child.kill("SIGKILL"); } catch {} }
      }
    },
  };
}
let shooter = null, profiles = null;
/** Screenshot of html at width x height into shot; profiles live under dir until closeShots. */
export async function renderShot(html, shot, width, height, dir) {
  profiles = dir;
  try {
    shooter ??= await openShooter(join(dir, "chrome-profile"));
    await shooter.shoot(html, shot, width, height);
  } catch {
    // Fallback to one-shot background headless clone if the persistent CDP session drops.
    try { shooter?.close(); } catch {}
    shooter = null;
    try { execFileSync(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--user-data-dir=${join(dir, "chrome-profile-one")}`, `--window-size=${width},${height}`, "--force-device-scale-factor=1", "--allow-file-access-from-files", `--screenshot=${shot}`, `file://${html}`], { stdio: "ignore", timeout: 60000 }); } catch { /* the screenshot decides */ }
  }
}
/** Ends the shared browser and removes its profiles. */
export async function closeShots() {
  await shooter?.close();
  shooter = null;
  if (!profiles) return;
  for (const p of ["chrome-profile", "chrome-profile-one"]) try { rmSync(join(profiles, p), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
}
