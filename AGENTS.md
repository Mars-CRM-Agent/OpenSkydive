# OpenSkydive agent rules

Repository deltas on top of the host rules in `~/.codex/AGENTS.md`. `CLAUDE.md` imports this file.

## Layout

| Path | Owner | Language |
|---|---|---|
| `src/`, `bin/`, `test/` | core service: engine, executors, vision providers, MCP over stdio and HTTP | plain JavaScript (ESM, Node >= 20), no build step |
| `src/agent/` | built-in agent loop for the HUD (planner on local, open or streaming models) | plain JavaScript |
| `native-win/` | Windows helper (`openskydive-native.exe`): same protocol as `native/`, contract in `docs/windows-executor.md` | Rust (`windows` crate) |
| `app/` | macOS app: menu bar, permission onboarding, settings, control HUD, service lifecycle | Swift (AppKit, SwiftUI only where it is simpler) |
| `ci/gcp/` | CI on Google Cloud Build: Windows unit tests and the site publish (`docs/ci.md`); GitHub Actions no longer runs on push | bash, PowerShell, Cloud Build YAML |
| `design/` | icon and brand sources (SVG, Figma exports), app icon sets | SVG and PNG |

## Requirement for users

The default macOS executor is OpenSkydive's own helper (`OpenSkydiveNative.app`, inside OpenSkydive.app): it needs
only Accessibility and Screen Recording for OpenSkydive, and no ChatGPT or Codex at all (founder 2026-12-16). The
optional `chatgpt` backend (`executor.backend` / `OPENSKYDIVE_EXECUTOR=chatgpt`) needs the ChatGPT desktop app
(`/Applications/ChatGPT.app`) installed with its defaults; signing in to ChatGPT or Codex, activating Codex, or
installing the Codex CLI is not needed there either: OpenSkydive starts the app's bundled computer-use runtime itself, with its own state directory
(`~/.local/state/openskydive/runtime`), never Codex's `~/.codex`. On first use macOS asks to grant the app's
Computer Use helper Accessibility and Screen Recording. Tell users without Codex exactly this; `openskydive doctor`
reports whether the app is usable. Keep this true: do not make the executor depend on a Codex login or config.

## Rules

- **Code and docs recall:** This repository keeps its own dedicated `local-search` project index (`~/.local/share/local-search/openskydive/index.db`, synced every minute with `--repo-only` for `code` and `docs`). Running `local-search query|search ... --corpus code|docs` from this checkout or any linked worktree routes to it automatically; from outside the repository, pass `--path` into this checkout or `--db ~/.local/share/local-search/openskydive/index.db`. History, report and memory queries continue to use the host index.
- Platform parity (founder 2026-12-19): a feature driven by the account or the service (credits, plans, notices,
  hosted models, Mars Voice, anything read from `/account` or the server) ships on macOS (`app/`) and Windows
  (`app-win/`) in the same change, built and checked on both (the Windows build and captures on the ROG). Do not ship
  it Mac-only with a gap entry; a gap entry is only for a platform limit, named with its evidence.
- Windows work and test directories on the ROG: always create them under `D:\src\osd-<name>`, never on `C:` (to keep
  the system drive clear). When a legacy script requires `C:\Users\admin\src\osd-<name>`, leave only a directory
  junction there (`cmd /c mklink /J C:\Users\admin\src\osd-<name> D:\src\osd-<name>`), and remove junctions with
  `cmd /c rmdir`, never `Remove-Item -Recurse`.

- An agent setting up OpenSkydive for a user, or asked to show or reproduce the README demos (the pelican in
  Notes, five cursors in Excel or 剪映), follows `docs/reproduce-demos.md` step by step; keep it true when a
  demo's steps, prompts or measurements change.

- The project is public-facing open source. Docs, code comments and commit messages are English.
- The app UI ships in English, Simplified Chinese and Traditional Chinese (founder 2026-12-16). Write UI text in
  English in the Swift source: SwiftUI literals are looked up by themselves; a string built in code or handed to
  AppKit goes through `String(ui:)`, never `String(localized:)`, so a language change applies live (a word the service sends, through `localizedLookup`, in Runtime.strings).
  Add every new key to both `app/Resources/zh-Hans.lproj` and `zh-Hant.lproj` (Taiwan wording); `app/build.sh`
  prints `l10n: … missing` for any it lacks. Never test UI logic against displayed text.
- Original work only. Use Skydive's interaction patterns (permission onboarding with a drag-into-list helper,
  a hotkey-summoned "talk or type" bar, a listening state, stop, a cursor companion, settings) as a reference,
  but never copy OpenAI's assets, icons, exact copy or visuals. The brand mark is an infinity loop made of
  translucent, Photos-like coloured glass petals, with a mouse cursor in the centre.
- The app service listens on `127.0.0.1:18790` (`/mcp`, `/health`). On this host OpenSkydive.app hosts it (founder
  2026-12-15), so the service runs under the app's Accessibility and Screen Recording grants (`/health` ax_trusted true);
  the app opens at login and runs this checkout's service (`defaults read fun.brezza.openskydive.app serviceHome`).
  `restart` always acts on this Mac's own service. After a change under `src/`, run `openskydive restart` (the app starts the service again within about 1 s; it waits for
  `/health` from the new process and prints its pid, start time and ax_trusted, so add no `sleep` or `curl /health`), then
  `node test/e2e-http.js` (on a routed Mac it checks a service of this checkout on a test Mac, see Tests). The LaunchAgent `fun.brezza.openskydive` is retired: never bootstrap or kickstart it, since a
  launchd-started node may not post mouse events.
- Tests: `npm test` (unit) uses fakes, temp dirs and port 0, so it runs any time, in parallel. Live tests (anything that
  drives real apps, the pointer, the approvals list or the service: `test/e2e-*.js`, `bench/*`) and `openskydive
  restart` wait their turn in one host-wide FIFO queue (`src/live-queue.js`); they join it themselves. See it with
  `openskydive queue`; wrap a sequence the scripts do not queue themselves in `openskydive queue -- <command>`, and add
  `--app <bundle id>` (repeatable) for each app it drives: the queue approves and starts it in the background and revokes
  what it added on exit, so never chain `trust allow`, `open -g -a` and a revoke trap by hand. Never
  start a live test outside it. `node test/e2e-http.js` drives Calculator: it approves and starts it in the background
  (`open -g`) and revokes the approval it added on exit, so do not trust or revoke Calculator by hand around it.
  A Mac a person works at (the founder's MBP) has its presence gate on (`~/.local/state/openskydive/queue-idle-s`,
  seconds; `src/presence.js`): `queue --app` runs there wait until nobody has used it that long. Never turn the gate
  off, or run a bench there outside the queue, to get a run through sooner.
- **Mac tests that open windows or make sound run on a test Mac, never on the Mac the founder works at** (founder
  2027-01-02). A Mac with `~/.local/state/openskydive/queue-route.json` sends every `openskydive queue -- <command>` and
  every script that queues itself to its test Macs, which wait their turn in the host's own pool; while none is free
  the run waits, and nothing falls back to this Mac. How it works, and the options below: `docs/test-macs.md`.
  1. Write the command as before: `openskydive queue [--app <bundle id>] -- node shots.mjs out/`. The checkout (or, outside
     one, the current folder) is copied over and every file the run wrote comes back to the same place here.
  2. Name what else it needs: `--send <path>` for a file or folder outside the checkout, or ignored by git (a built
     `.app`), that it reads or writes; `--need audio|audio-loopback|chatgpt|app:<name>`; `--env <NAME>`; `--serve` for a
     service of this checkout (`OPENSKYDIVE_TEST_URL`).
  3. Only when it cannot run there, `openskydive queue --local "<why>" -- <command>`; the reason is logged. Voice and
     pointer-marking tests never run locally.
  4. Do not run `osascript`, `open`, `screencapture` or a test copy of the app by hand for a test. A new live script calls
     `liveSetup` or `enterLiveQueue` before it opens anything, or imports `src/test-mac-only.js` first.
  `npm test`, builds and `openskydive restart` are not affected.
- Every request must end with the executor's `reset()` (`turn_ended`, then `js_reset`). A turn that never ends keeps the
  Computer Use service's event taps on the app; a leaked binding keeps ScreenCaptureKit
  streams alive and loads WindowServer.
- Files: aim for 200 lines or fewer, hard limit 300. Commits carry `Changes:`, `Validation:`, `Impact:` and
  `Traceability:` sections. Stage explicit paths only; other tabs work in this checkout at the same time.
- Swift builds go through `cpu-build-gate`. The GitHub repository `Mars-CRM-Agent/OpenSkydive` is public
  (founder 2026-12-16; NOTICE.md carries the no-affiliation statement): every commit is published, so never commit
  secrets, personal data, internal hostnames or private paths.
- Host rollout (founder 2026-12-15): mcp-sync registers the service for Claude only. Grok follows once the Claude
  pilot on Device Hub physical-iPhone flows is stable, Antigravity last; do not register other agents before that.
  Desktop agent apps are connected by hand over MCP (founder 2026-12-15): WorkBuddy, 豆包工作 (Doubao), Grok Bot and
  DeepSeek Harness (`dsh`, via `~/.dsh/cordis.patch.yml`). Open-source agent projects are supported the same way
  (founder 2026-12-16): OpenCode, Oh My Pi (`omp`), Hermes Agent, OpenClaw and Cindy (desktop app),
  each connected over MCP by hand.
  Their setup and verified status live in `docs/clients/<client>.md`; Grok Bot is not the Grok CLI above.
  On Windows the command bar's decider is Antigravity (founder 2026-12-16: "在 Win 上用 antigravity 接入"):
  `openskydive antigravity`, `docs/clients/antigravity.md`; it registers its own `openskydive-decider` server with agy.
  Grok Bot runs in the cloud and cannot add `127.0.0.1` as a connector: point it at `docs/clients/grok-bot.md`,
  which it reads on the Mac and uses to choose its own route (direct curl, a helper it builds, or a connector,
  which needs a public URL and the founder's approval).
