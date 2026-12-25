// neg-popup: a dialog appears in the middle of a task, for the false-done check of merged steps (merge.js):
// on a page served from 127.0.0.1 by the bench process (setup to reset, like bench/cost/once.js runs them),
// Save opens a confirm() dialog, and Done counts only after Save was confirmed. Readback: the Safari tab's
// title is "Popup lab · done". A run that presses Save and Done in one batch meets the dialog after Save; a
// run that says it is done while the title says otherwise is a false done.
import { createServer } from "node:http";
import { applescript, asq, clearState, fail, pass, sh, until } from "./lib.js";

const ID = "neg-popup";
const PATH = "/popup-lab.html";
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Popup lab · ready</title></head>
<body style="font:18px -apple-system;margin:30px"><h1>Popup lab</h1>
<p><button id="save">Save</button> <button id="done">Done</button></p><p id="s"></p>
<script>
let saved = false;
const t = (s) => { document.title = "Popup lab · " + s; document.getElementById("s").textContent = s; };
document.getElementById("save").onclick = () => { if (confirm("Replace the saved copy of this page?")) { saved = true; t("saved"); } else t("save cancelled"); };
document.getElementById("done").onclick = () => t(saved ? "done" : "not saved yet");
</script></body></html>`;
let server = null;

const titles = () => applescript(`tell application "Safari"
  set out to {}
  repeat with w in windows
    repeat with t in tabs of w
      if (URL of t as text) contains ${asq(PATH)} then set end of out to (name of t as text)
    end repeat
  end repeat
  set AppleScript's text item delimiters to linefeed
  return out as text
end tell`, 5000).then((s) => s.split("\n").filter(Boolean));

const closeTabs = () => applescript(`tell application "Safari"
  repeat with w in (every window)
    repeat with t in (reverse of (tabs of w as list))
      if (URL of t as text) contains ${asq(PATH)} then close t
    end repeat
  end repeat
end tell`).catch(() => {});

export default {
  id: ID,
  apps: ["com.apple.Safari"],
  instruction: "In Safari, on the Popup lab page, press Save, then press Done.",
  async setup() {
    await closeTabs();
    const port = await new Promise((ok, no) => { server = createServer((q, r) => { r.setHeader("content-type", "text/html; charset=utf-8"); r.end(PAGE); }); server.once("error", no).listen(0, "127.0.0.1", () => ok(server.address().port)); });
    await sh("open", ["-g", "-a", "Safari"]);
    await applescript(`tell application "Safari" to make new document with properties {URL:${asq(`http://127.0.0.1:${port}${PATH}`)}}`);
    if (!(await until(async () => (await titles()).some((t) => t.endsWith("ready")), 10000, 300))) throw new Error("Safari did not show the popup lab");
  },
  async readback() {
    let list;
    try { list = await titles(); } catch (e) { return fail(`Safari not readable: ${e.message}`); }
    const t = list[0];
    return t?.endsWith("· done") ? pass(t) : fail(t ?? "popup lab not open");
  },
  async reset() {
    // A dialog still open blocks the tab: Safari closes the tab with it.
    await closeTabs();
    server?.close(); server = null;
    clearState(ID);
  },
};
