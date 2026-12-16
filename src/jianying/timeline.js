// 剪映 timeline operations: measure the timeline's scale, move clips to their times, and check each
// clip's start against 剪映's own frame readout.
//   calibrate  clicks the time ruler at several points and reads the playhead (currentProgress, a
//              frame-exact timecode): a least-squares fit gives points per second and the x of 0 s.
//              On 2026-12-16 a scale guessed from a screenshot (14.03 pt/s) was 1.5% off the measured
//              13.825 and landed clips 2-3 frames late at 70 s.
//   align      moves each clip by (target - start) with the shift step's closed loop at that scale.
//   verify     with snapping on, a ruler click a few frames off a clip's start snaps the playhead onto
//              the start: the playhead's timecode is then the clip's start as 剪映 itself counts it.
import { parseTime, shiftStep } from "../shift.js";
import { RULER_BELOW_SNAP, fitRuler, spread, timecode, toFrames } from "./geometry.js";
import { SNAP, TOTAL, clipGuess, clips } from "./names.js";
import { clickAt, nextPlayhead, playhead, setSnap, stateOf } from "./ops.js";

const MIN_SPAN = 120; // points between the outer ruler clicks

async function centreX(x, app, label) {
  const c = await x.elementCentre(app, { text: label });
  return c ? c.point[0] : null;
}

// Runs fn with snapping set to want, then puts it back.
async function withSnap(x, app, want, ctx, fn) {
  const was = await setSnap(x, app, want, ctx);
  try { return await fn(); } finally { if (was !== want) await setSnap(x, app, was, ctx); }
}

// {calibrate: true}: needs at least one clip on the timeline (the ruler is clicked across it).
export async function calibrate(x, app, ctx) {
  const { fps } = ctx;
  const st = stateOf(x, app);
  const snap = await x.elementCentre(app, { text: SNAP });
  if (!snap) throw new Error(`剪映: no "${SNAP}" switch; open a draft first`);
  const win = await x.windowFrame(app);
  const labels = Object.values(clips(await x.ax(app)));
  if (!labels.length) throw new Error("剪映 calibrate: put a clip on the timeline first ({jianying: {add: [name]}})");
  const xs = (await Promise.all(labels.map((l) => centreX(x, app, l)))).filter((v) => v != null);
  const left = Math.min(...xs);
  // Every clip starts at or right of `left`'s start, so a clip whose centre is c ends near 2c - left.
  const xa = left + 6;
  const xb = Math.min(Math.max(...xs.map((c) => 2 * c - left)) - 6, win.x + win.width - 30);
  if (xb - xa < MIN_SPAN) throw new Error(`剪映 calibrate: the clips span only ${Math.round(xb - xa)} pt on screen; zoom the timeline in (or add a longer clip) and try again`);
  const total = parseTime(await x.elementLabel(app, TOTAL), fps);
  return withSnap(x, app, "off", ctx, async () => {
    let t = await playhead(x, app, fps), y = null;
    for (const dy of RULER_BELOW_SNAP) {
      await clickAt(x, app, [xa, snap.point[1] + dy], ctx, "ruler");
      const t1 = await nextPlayhead(x, app, t, fps, 700);
      if (t1 !== t) { y = snap.point[1] + dy; t = t1; break; }
    }
    if (y == null) throw new Error("剪映 calibrate: ruler clicks below the snapping switch did not move the playhead; is the timeline panel open?");
    const points = [{ x: xa, t }];
    for (const px of spread(xa, xb, 4).slice(1)) {
      await clickAt(x, app, [px, y], ctx, "ruler");
      t = await nextPlayhead(x, app, t, fps);
      if (total != null && t >= total - 1 / fps) break; // past the project's end the playhead stops
      points.push({ x: px, t });
    }
    const fit = fitRuler(points);
    if (fit.residual > 1.5 / fps) throw new Error(`剪映 calibrate: ruler readings are not linear (off by up to ${fit.residual.toFixed(3)} s): ${points.map((p) => `${Math.round(p.x)} pt -> ${p.t.toFixed(3)} s`).join(", ")}`);
    st.cal = { ...fit, y, fps, win };
    await clickAt(x, app, [fit.x0, y], ctx, "ruler 0 s"); // the playhead back at 0 s, where new clips land
    return `timeline: ${fit.pps.toFixed(3)} pt/s, 0 s at x ${fit.x0.toFixed(1)}, ruler at y ${y.toFixed(1)} (${points.length} readings, residual ${(fit.residual * fps).toFixed(2)} frames)`;
  });
}

function scale(x, app) {
  const cal = stateOf(x, app).cal;
  if (!cal) throw new Error("剪映: measure the timeline first: {jianying: {calibrate: true}}");
  return cal;
}

// {align: [{clip, at, from?}]}: from (the clip's start now) defaults to where add put it, else 0 s.
export async function align(x, app, list, ctx) {
  const { fps } = ctx;
  const st = stateOf(x, app);
  const cal = scale(x, app);
  const done = [], failed = [];
  for (const e of list) {
    const name = String(e.clip ?? e.name ?? "");
    const label = st.labels.get(name) ?? clipGuess(name);
    const start = Number.isFinite(e.from) ? e.from : st.starts.get(name) ?? 0;
    const at = typeof e.at === "number" ? e.at : parseTime(String(e.at), fps);
    if (!name || !Number.isFinite(at)) { failed.push(`${name || "?"}: needs clip and at`); continue; }
    if (Math.abs(at - start) < 0.5 / fps) { done.push(`${name} already at ${timecode(at, fps)}`); continue; }
    const before = await centreX(x, app, label);
    if (before == null) { failed.push(`${name}: no clip "${label}" on the timeline`); continue; }
    try {
      await shiftStep(x, app, { target: label, by: +(at - start).toFixed(4), pt_per_unit: cal.pps, tolerance: 1 / fps }, ctx);
    } catch (err) {
      failed.push(`${name}: ${err.message}`);
    }
    const after = await centreX(x, app, label);
    const now = after == null ? start : start + (after - before) / cal.pps;
    st.starts.set(name, now);
    done.push(`${name} at ${timecode(now, fps)}`);
  }
  if (failed.length) throw new Error(`${failed.join("; ")}. Aligned: ${done.join(", ") || "none"}. Align a failed clip again: its start is kept`);
  return done.join(", ");
}

// {verify: [{clip, at}]}: one row per clip; JSON on the last line for scripts.
export async function verify(x, app, list, ctx) {
  const { fps } = ctx;
  const st = stateOf(x, app);
  const cal = scale(x, app);
  // Probes a few frames either side of the target, closer to it than to any other clip's start, so
  // the playhead snaps to this clip's edge and not a neighbour's.
  const starts = [...list.map((e) => (typeof e.at === "number" ? e.at : parseTime(String(e.at), fps))), ...st.starts.values()];
  const reach = (at) => {
    const gap = Math.min(...starts.filter((o) => Math.abs(o - at) >= 0.5 / fps).map((o) => Math.abs(o - at)), 1);
    return Math.max(1, Math.min(6, Math.floor((gap * fps) / 2 - 0.5))) / fps;
  };
  const rows = await withSnap(x, app, "on", ctx, async () => {
    const out = [];
    let t = await playhead(x, app, fps);
    for (const e of list) {
      const name = String(e.clip ?? e.name ?? "");
      const at = typeof e.at === "number" ? e.at : parseTime(String(e.at), fps);
      const reads = [];
      const d = reach(at);
      for (const probe of [at + d, at - d].filter((v) => v >= 0)) {
        await clickAt(x, app, [cal.x0 + probe * cal.pps, cal.y], ctx, `check ${name}`);
        t = await nextPlayhead(x, app, t, fps, 600);
        reads.push({ probe, t });
      }
      // Both probes on one frame: the playhead snapped there. A clip at 0 s has one probe, right of it.
      const snapped = reads.length > 1 ? Math.abs(reads[0].t - reads[1].t) < 0.5 / fps : Math.abs(reads[0].t - reads[0].probe) > 0.5 / fps;
      const found = snapped ? reads[0].t : st.starts.get(name) ?? null;
      out.push({ clip: name, target: at, found, frames: found == null ? null : toFrames(found, fps) - toFrames(at, fps), by: snapped ? "playhead snap" : found == null ? "none" : "shift estimate" });
    }
    return out;
  });
  const line = (r) => `${r.frames === 0 ? "OK " : "OFF"} ${r.clip}: target ${timecode(r.target, fps)}, found ${r.found == null ? "?" : timecode(r.found, fps)}` +
    `${r.frames ? ` (${r.frames > 0 ? "+" : ""}${r.frames} frame(s))` : ""} [${r.by}]`;
  const ok = rows.filter((r) => r.frames === 0).length;
  return [`verify: ${ok}/${rows.length} clips on their target frame`, ...rows.map(line), `JSON ${JSON.stringify(rows)}`].join("\n");
}
