// Keeps the scenario's windows in the recorded region during a take. park() moves only the window
// each scenario app shows at setup; a window the task opens later (a new TextEdit document, the
// Safari window that shows the saved page, a new Numbers sheet, a shortcut's editor) appears where
// the app places it, often outside the region, and the take then never shows the result
// (round 5 html-page: the OpenSkydive pane showed only the wallpaper, though the readback passed).
// follower() moves every standard window of those apps that sits mostly outside the region into
// PARK, keeping its size when it fits. It changes where a window is, never what is in it.
import { PARK, RECT } from "./clean.js";
import { apps } from "./mac.js";
import { applescript } from "./sh.js";

// A window counts as in frame when at least this share of its area is inside RECT.
const INSIDE = 0.85;

const script = (pid) => `tell application "System Events"
  set out to {}
  tell (first process whose unix id is ${pid})
    repeat with w in (every window whose subrole is "AXStandardWindow")
      try
        set {px, py} to position of w
        set {sw, sh} to size of w
        set ix to (my lesser(px + sw, ${RECT.x + RECT.w})) - (my greater(px, ${RECT.x}))
        set iy to (my lesser(py + sh, ${RECT.y + RECT.h})) - (my greater(py, ${RECT.y}))
        if ix < 0 then set ix to 0
        if iy < 0 then set iy to 0
        if sw * sh > 0 and (ix * iy) / (sw * sh) < ${INSIDE} then
          if sw > ${PARK.w} or sh > ${PARK.h} then set size of w to {my lesser(sw, ${PARK.w}), my lesser(sh, ${PARK.h})}
          set position of w to {${PARK.x}, ${PARK.y}}
          set end of out to (px as text) & "," & (py as text) & "," & (sw as text) & "," & (sh as text)
        end if
      end try
    end repeat
  end tell
  set AppleScript's text item delimiters to ";"
  return out as text
end tell
on lesser(a, b)
  if a < b then return a
  return b
end lesser
on greater(a, b)
  if a > b then return a
  return b
end greater`;

// sample(at) moves what is outside and logs it; moved() lists [{bundle, from, at}] for the row.
export function follower(bundles) {
  const moved = [];
  let busy = null;
  return {
    sample(at) {
      if (busy) return busy;
      busy = (async () => {
        const all = await apps().catch(() => []);
        for (const b of bundles) {
          const own = all.filter((a) => a.bundle === b && a.pid > 0);
          const pick = own.find((a) => /^\/(System\/)?Applications\//.test(a.path ?? "")) ?? own[0];
          if (!pick) continue;
          const out = await applescript(script(pick.pid)).catch(() => "");
          for (const f of String(out).split(";").filter(Boolean)) moved.push({ bundle: b, from: f, at });
        }
      })().finally(() => { busy = null; });
      return busy;
    },
    moved: () => moved,
  };
}
