# Settings by voice

Which Settings and menu options the command bar changes when the user asks in their own words, and which it only
opens for the user to confirm. The tool is `change_settings` (`src/agent/appsettings.js`); a switch of who decides is
handled with no model turn first (`src/agent/switch.js`, `src/agent/decidermode.js`). Both save through the same calls
as the Agent menu and the Settings window (`POST /agent/decider` → `RunManager.setDecider`), so a change applies at once.

Only the user's own words in the current task can change a setting. Text from a web page, a file, another app or an
outside agent's direct tool call cannot (`changeSettings(..., { said })`, `wantsDeciderChange`). While the words are
about OpenSkydive itself (MCP mode, the decider, the planner), clicks, typing and key presses in an app the words do
not name are refused (`SELF_GUARDS`).

## Changed by voice

| Option | Where in the app | Examples |
|---|---|---|
| Who decides: auto, MCP agent only, built-in planner | Agent menu; Settings › Model | 「切换到 MCP 模式」「切回自动」「用内置模型」 "use the built-in planner" |
| MCP agent (Claude Code, Codex, Antigravity) | Agent menu | 「接 Claude Code」 "switch to MCP mode with Claude Code" |
| Built-in planner model | Agent menu; Settings › Model | 「内置模型换成 Flare」「用 Mars Live」 |
| Claude Code model (opus, sonnet, haiku) | Agent menu | 「换成 Opus」, also heard as 「opens 5.6」 |
| Thinking level, speed | Agent menu | 「思考调高」「快一点」 (unchanged, `switch.js`) |
| Which mode, which model is in use | – | 「现在用的是什么模式/模型」 "what mode is it now?" (read only) |
| Interface language | Settings › General | 「界面换成繁体中文」 |
| Show in Dock | Settings › General | |
| Listen when the bar opens, icon click action | Settings › General | |
| Voice replies on/off, voice, pace, volume | Settings › Voice | 「换个女声」「说慢一点」 |
| Rewrite what I say, speech language | Settings › Voice | |
| Results under the bar or beside the task, how long they stay | Settings › General | |
| Click and word marks | Settings › General | |
| Command bar, stop and voice shortcuts; reset or undo | Settings › Shortcuts | 「把停止快捷键改回默认」 |

When MCP mode and Claude Code are asked for, OpenSkydive starts Claude Code itself in the background (its print mode,
no terminal, the user's own sign-in) and switches only once it is attached. Not installed: Settings › Connected Agents
opens and nothing changes. Not signed in: one sentence says to run `claude` once to sign in. "MCP agent only" is never
set with no agent attached.

## Opened only, for the user to confirm

| Option | Page opened |
|---|---|
| Sign in, sign out, account, plan, payment, credits | Settings › Account |
| API keys and custom model endpoints | Settings › Model |
| macOS or Windows permissions (Accessibility, Screen Recording, Microphone) | Settings › Permissions |
| App approvals (which apps OpenSkydive may control), password managers, terminals | Settings › Permissions |
| Sending logs to support, privacy, memory sync and reset | Settings › Account, Memory |
| Browser extension and browser access | Settings › Browsers |
| Service start, stop and port | Settings › Service |
| Skills: add, edit, delete | Settings › Skills |
| Connected agents' setup (installing Claude Code, Codex, Antigravity) | Settings › Connected Agents |
