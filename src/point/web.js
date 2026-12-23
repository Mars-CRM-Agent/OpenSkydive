// Point shots in a web page (founder 2026-12-22): when the pointer is on a Chromium browser that is on and has its
// DevTools port open (executor/web-cdp.js), the shot also keeps the page itself with the DOM element under the
// pointer boxed, numbered and captioned with the words said: <n>-web.png beside the screen shot, listed in notes.md,
// so it is forwarded with the batch. Any failure (Safari, no port, nothing under the point) keeps the plain shot.
import { writeFileSync } from "node:fs";
import { knownHighRisk } from "../executor/highrisk.js";
import { browserAllowed, browserOf } from "../executor/browsers.js";
import { openPage } from "../web-core/web-cdp.js";

// {file, tag, label, url} or null. x, y: the shot's pointer in screen points (macOS) or physical pixels (Windows).
export async function webMark({ app, x, y, n, words = "", file }, { open = openPage, allowed = browserAllowed, os = process.platform } = {}) {
  const hit = knownHighRisk(app);
  const b = browserOf(hit);
  if (!b || !allowed(hit) || x == null || y == null) return null;
  const page = await open(b.id).catch(() => null);
  if (!page) return null;
  try {
    const vp = await page.viewport();
    const k = os === "win32" ? vp.dpr || 1 : 1;
    const el = await page.elementAt(x / k - vp.x, y / k - vp.y);
    if (!el) return null;
    writeFileSync(file, await page.markedShot([{ n, rect: el.rect, note: words }]));
    return { file, tag: el.tag, label: el.label, url: vp.url };
  } catch { return null; } finally { page.close(); }
}
