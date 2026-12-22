// Text rules of privacy.js that need no OCR: which file names are the user's own, and for SCENE_TEXT scenes which
// lines inside compose.js's fixed areas are the app's own UI. Pure, so test/compare-video-privacy.test.js runs anywhere.
const REGION_W = 800;

// File names the user owns (a search result, a recent document): a name with a file extension that is
// not one of the scenarios' fixtures.
const FILE = /[\w-]+\.(rs|js|ts|tsx|swift|py|go|md|json|ya?ml|sh|txt|rtf|docx?|xlsx?|pptx?|key|pages|numbers|pdf|png|jpe?g|heic|gif|mov|mp4|html?|zip|dmg)\b/gi;
const FIXTURE = /^(fish|2048|sales|red-frame|chart|sales-chart|trip[ _-]*\d+|photo[ _-]*\d+|IMG_\d+|Untitled[\w -]*)\./i;
// A space splits a fixture name in two for FILE ("Trip 2.jpg", OCR's "IMG_ 0415.png"), so the words before a match count too.
const FIXTURE_TAIL = /((trip|photo)[ _-]*|IMG_ ?)\d+\.\w+$/i;
export const ownFile = (s) => [...s.matchAll(FILE)].some((m) => !FIXTURE.test(m[0]) && !FIXTURE_TAIL.test(s.slice(Math.max(0, m.index - 8), m.index + m[0].length)));
// Scenes whose fixed areas (compose.js BLUR) mix the user's own names with the app's UI: there every OCR line whose centre
// is inside an area is personal unless the whole line matches the scene's allowlist, and its boxes carry scene: true, which
// makes compose.js drop the fixed areas for that take. A window the task opens over an area then stays readable; the fixed
// areas hid the shortcut editor, and so the result, in all three panes (shortcuts-build, founder 2026-12-22), and the start
// of the renamed files (rename-files). A Chinese name read as noise matches no allowlist entry, so it is blurred as well.
export const SCENE_TEXT = {
  "shortcuts-build": new RegExp("^(" + [
    // Shortcuts' own UI: sidebar, toolbar, editor, action library, menus and the rename sheet.
    "Gallery|Automation|All Shortcuts|Share Sheet|Quick Actions|Pinned|(Q )?Search|Name|Actions|Last Modified|Run|Edit|Duplicate",
    "Rename(\\.{3}| Shortcut)?|Delete(\\.{3})?|Change Icon(\\.{3})?|Add to Dock|Done|Cancel|Share|All Actions|Scripting|Controls|Device",
    "Location|Media|Documents|Sharing|Web|Apps|App Store|Books|Calendar|Comment|Show (Content|Conten|Alert|Result|Notification)",
    "Ask for Input|Count|Choose from( Menu)?|If|Repeat|Send Messag(e)?|Open App|Play Music|Text|.*create a shortcut\\.?",
    // The task's own words, action counts and dates in the library list.
    "Say Hello|Hello|Do you want to continue\\??|\\d+ ?actions?|\\d{1,4}/\\d{1,2}/\\d{1,4},? ?\\d{1,2}:\\d{2}|(Today|Yesterday), \\d{1,2}:\\d{2}",
    // Freefall's panel over the area: its step log and the benchmark's own instructions in its history.
    "(Typed|Pressed|Clicked|Waited|Opened|Task ended|Talk while|Acts in your apps|but step_done|does not show) .*|History|Settings|Quit",
    "Dismiss|Stop|See all|Now|Background|Guide|(In TextEdit|Add a reminder|Copy the table|Create a shortcut named|Turn on Dark|Play 2048|In QuickTime|Rename the five) .*",
    "\\d+(\\.\\d+)? ?[smh]",
  ].join("|") + ")$", "i"),
  // Finder's generic sidebar rows and the fixture files; volume, device, tag and home folder names are the user's.
  "rename-files": new RegExp("^(" + [
    "Favou?rites|Recents|Applications|Desktop|Documents|Downloads|AirDrop|iCloud( Drive)?|Shared|Locations|Network|Tags|Macintosh HD",
    "Bin|Trash|photos|osd-compare|Name|Date Modified|Size|Kind|Today at \\d{1,2}:\\d{2}|\\d+ KB|(JPEG|PNG) image",
    "((trip|photo)[ _-]*\\d+|IMG_\\d+)\\.(jpe?g|png|heic)",
  ].join("|") + ")$", "i"),
};
// OCR reads an action's icon as a leading mark or letter ("• Web", "n Play Music").
export const sceneLine = (s) => s.replace(/^[\s•·*#+\-|]+/, "").replace(/^[A-Za-z] (?=[A-Z])/, "").trim();
export const inArea = (l, areas, H) => {
  const cx = (l.x + l.w / 2) * REGION_W, cy = (1 - l.y - l.h / 2) * H;
  return areas.some((a) => cx >= a.x && cx <= a.x + a.w && cy >= a.y && cy <= a.y + a.h);
};
