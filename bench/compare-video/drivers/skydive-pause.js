// Skydive's weekly-usage pause. When a Skydive session starts in the launcher's voice form, the
// launcher may show "Paused at NN% weekly usage" with a Continue button; nothing runs until it is
// pressed, and a new helper session shows it again. Rules (lead, 2026-12-17): read NN first and never
// press above MAX_PERCENT; press Continue at most once per batch, in the same helper session as the
// speech that follows; a second pause in a batch stops the batch. A stop is a StopError, which
// take.js turns into exit code 4 and skydive-batch.js into the end of the batch.
import { existsSync, writeFileSync } from "node:fs";
import { screenBoxes } from "../lib/ax.js";
import { movePointer } from "../lib/mac.js";
import { cliclick, sleep, until } from "../lib/sh.js";

export const MAX_PERCENT = 80;
// SKYDIVE_EXTRA_USAGE_OK=1: the founder approved spending Skydive's extra usage for a batch (事项 690,
// 2026-12-25). Continue is then pressed above MAX_PERCENT and once per paused helper session; each
// press is logged in the row. Never set it without that approval.
const extraOk = () => process.env.SKYDIVE_EXTRA_USAGE_OK === "1";
const AREA = { x: 900, y: 0, w: 800, h: 240 }; // the launcher and the badge under it

export class StopError extends Error {
  constructor(message) { super(`STOP: ${message}`); this.stop = true; }
}

// {percent, button} while the badge shows, else null.
export async function readPause() {
  const boxes = await screenBoxes(AREA);
  // "Paused at 68% weekly usage" (2026-12-17) or "Paused · <1% of weekly limit left" (2026-12-25).
  const label = boxes.find((b) => /Paused at\s*\d+\s*%|Paused.*\d+\s*%\s*of weekly limit left/i.test(b.text));
  if (!label) return null;
  const n = Number(/(\d+)\s*%/.exec(label.text)[1]);
  const percent = /limit left/i.test(label.text) ? (/<\s*\d/.test(label.text) ? 100 : 100 - n) : n;
  // OCR returns Continue as its own box, with a trailing chevron, or (2026-12-25, MBP) merged into the
  // label line; in the last case the button is the label's right end.
  const own = boxes.find((b) => /^continue\b/i.test(b.text.trim()));
  const merged = !own && /continue\s*\W*$/i.test(label.text) ? { x: label.x + label.w - 60, y: label.y, w: 50, h: label.h } : null;
  return { percent, text: label.text, button: own ?? merged };
}

// Continue already pressed in this batch (SKYDIVE_CONTINUE_FILE, set by skydive-batch.js) or process.
let pressedHere = false;
const file = () => process.env.SKYDIVE_CONTINUE_FILE;
const pressed = () => pressedHere || Boolean(file() && existsSync(file()));
function markPressed(percent) {
  pressedHere = true;
  if (file()) writeFileSync(file(), JSON.stringify({ at: new Date().toISOString(), percent }));
}

// Waits up to `wait` ms for the voice session's badge. Returns {percent, continued}.
export async function clearPause({ wait = 8000 } = {}) {
  let pause = await until(readPause, { timeout: wait, every: 1000 });
  // The badge draws its button a moment after its label: read again before giving up on it.
  for (let i = 0; pause && !pause.button && i < 3; i++) { await sleep(1000); pause = (await readPause()) ?? pause; }
  if (!pause) return { percent: null, continued: false };
  if (pause.percent > MAX_PERCENT && !extraOk()) throw new StopError(`Skydive is paused at ${pause.percent}% weekly usage, above ${MAX_PERCENT}%; Continue not pressed`);
  if (pressed() && !extraOk()) throw new StopError(`Skydive paused again (${pause.percent}%) in this batch; a second Continue is not allowed`);
  if (!pause.button) throw new StopError(`Skydive is paused at ${pause.percent}% but its Continue button was not found (badge: ${pause.text})`);
  const b = pause.button;
  await cliclick(`c:${Math.round(b.x + b.w / 2)},${Math.round(b.y + b.h / 2)}`);
  markPressed(pause.percent);
  await sleep(1500);
  await movePointer(2300, 900);
  if (await readPause()) throw new StopError("Continue did not clear Skydive's pause");
  return { percent: pause.percent, continued: true, extra_usage: extraOk() && pause.percent > MAX_PERCENT };
}

// Whether the badge is back (checked after the speech).
export const pausedAgain = async () => Boolean(await readPause());

// Whether the launcher stays on "Slow connection" for `wait` ms. On the test MacBook Pro a helper
// session sometimes sat on "Listening · Slow connection" and never heard the spoken prompt
// (2026-12-25, 4 takes); such a take is void, not a Skydive failure.
export async function slowConnection({ wait = 15000 } = {}) {
  const shows = async () => (await screenBoxes(AREA)).some((b) => /slow connection/i.test(b.text));
  const end = Date.now() + wait;
  while (Date.now() < end) {
    if (!(await shows())) return false;
    await sleep(1500);
  }
  return true;
}
