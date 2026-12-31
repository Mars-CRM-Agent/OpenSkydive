// The planner (its prompt and tool descriptions), observer and reflector name the system they run on: macOS and cmd+ shortcuts on the Mac
// (the text unchanged, so Mac runs read what they always did), Windows and ctrl+ on Windows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { systemPromptFor, agentTools, osWords } from "../src/agent/tools.js";
import { observerPrompt, reflectorPrompt } from "../src/agent/observer.js";

const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const describe = (os, name) => agentTools(os).find((t) => t.function.name === name).function.description;
const prompts = (os) => [systemPromptFor(os), observerPrompt(os), reflectorPrompt(os), describe(os, "press_key"), describe(os, "quit_app")];

test("macOS: the prompts and tool descriptions keep their exact text", () => {
  // Hashes of the text before the prompts became per system (OpenSkydive 5420fb2); the system
  // prompt since its rule 7 asks for a look at each changed app before "done" (verify.js), and
  // since rule 2 enters a table in one type_text (tabs between values, Return after every row) and
  // rule 3 selects canvas objects instead of inserting new ones; the click tool takes option (a pop-up
  // or menu button's item); rule 3 sends a chat message only with type_text to, after the chat's header shows the name;
  // rule 7 starts an answer that the task could not be done with "NOT DONE:" (an unfinished run is refunded, refund.js).
  // rule 3 searches the web or opens a website with open_app search or url, never the address bar (weblink.js).
  // The opening lists place_bar, which moves or locks the command bar (barplace.js, #147).
  // A browser the user does not name is app "browser": the default browser or the one open (browser.js, #42).
  // rule 9 hands a check only the user may pass (CAPTCHA, a code, a payment) to them with hand_to_user (handover.js).
  // rule 8: a message that adds a request keeps the earlier ones, and the end answer gives each result (voice summary, PR #218).
  // rule 1: type only into the document the request names, and never make a named file that does not exist (missing.js).
  // mark_screen takes graph and track items by value; axes are for geometry on a grid (docs/screen-board.md).
  assert.deepEqual(prompts("darwin").map(sha), ["6eb5612493ac9261", "6f9c1178eea62155", "c89ce906168f8ee2", "669a040ac3dbf48b", "766b3621596605c0"]);
  assert.match(systemPromptFor("darwin"), /^You operate macOS apps for the user/);
  assert.match(systemPromptFor("darwin"), /cmd\+a in a text field/);
  assert.match(systemPromptFor("darwin"), /whole table in one type_text: each row's values separated by a tab character \(\\t\), and a newline \(\\n\) after every row, the last row too/);
  assert.match(describe("darwin", "type_text"), /\(\\t\) in text presses Tab and a newline \(\\n\) presses Return/);
  assert.equal(sha(JSON.stringify(agentTools("darwin"))), "00aed19852ef275e", "every Mac tool description and schema (open_app never takes a made-up address; observe says a line break in a value shows as ¶, in some apps as a space; change_settings decider, decider_agent, planner_model, claude_model; place_bar; native-tools fast paths; hand_to_user; resize_bar only when the user names the bar; mark_screen draws on screen like a pen and writes the screen board: look, items, clear; press_key accepts keys sequence; forward_points; type_text to; type_text and press_key window; open_app url/search; change_settings with voice_name, voice_pace, voice_volume, shortcuts, click_marks, word_marks; fill_password; change_settings icon_click)");
  assert.match(systemPromptFor("win32"), /A browser the user does not name \(浏览器, the browser\) is app "browser"/);
  assert.match(systemPromptFor("darwin"), /call open_app on that browser with search \(the words\) or url \(the address\) instead of typing into its address bar/);
});

test("Windows: the prompts name Windows and teach ctrl+, never macOS or cmd+", () => {
  for (const text of prompts("win32")) {
    assert.doesNotMatch(text, /macOS|\bcmd\+|Safari/, text.slice(0, 80));
  }
  assert.match(systemPromptFor("win32"), /^You operate Windows apps for the user/);
  assert.match(systemPromptFor("win32"), /ctrl\+a in a text field/);
  assert.match(systemPromptFor("win32"), /close Edge/);
  assert.match(observerPrompt("win32"), /operates Windows apps/);
  assert.match(reflectorPrompt("win32"), /operates Windows apps/);
  assert.match(describe("win32", "press_key"), /ctrl\+a/);
  assert.match(describe("win32", "quit_app"), /instead of press_key ctrl\+w or alt\+f4/);
  for (const t of agentTools("win32")) assert.doesNotMatch(JSON.stringify(t), /macOS|\bcmd\+|Safari|Dock/, t.function.name);
  assert.match(describe("win32", "resize_bar"), /press_key ctrl\+- or ctrl\+=/);
  assert.match(describe("win32", "change_settings"), /system follows Windows/);
  assert.equal(agentTools("win32").find((t) => t.function.name === "change_settings").function.parameters.properties.show_in_dock, undefined);
});

test("osWords: anything but win32 reads as macOS", () => {
  assert.equal(osWords("darwin").os, "macOS");
  assert.equal(osWords("linux").os, "macOS");
  assert.equal(osWords("win32").mod, "ctrl");
});
