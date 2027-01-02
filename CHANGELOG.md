# Changelog

What's new in each OpenSkydive release, newest first. Downloads and checksums are on
[GitHub Releases](https://github.com/Mars-CRM-Agent/OpenSkydive/releases) and https://openskydive.bot.

## Unreleased

### Improvements

- **Lighter glass edges**: the command bar, its buttons, menus and cards now have one fine, even edge instead of a thick bevel with bright corners on Windows and a dark outline on the Mac. (macOS and Windows)
- **Tasks start and finish sooner**: OpenSkydive plans the first step while it checks whether your sentence holds several tasks, and a typed task no longer pauses before it starts on a computer with many apps. (macOS and Windows)
- On Windows, typing, keys and clicks reach an app without the 2 to 3 seconds of waiting before them. In Calculator, Escape and Enter now work in the background, and its buttons are pressed directly.
- A sentence with several tasks starts about half a second sooner, and is split into its tasks more reliably. Spoken tasks connect to the hosted model while you are still speaking. (macOS and Windows)
- **See which agent goes where**: each agent's cursor now leaves the running badge in its own colour and flies to where it works. The badge and its Stop button are larger, the command bar folds into the badge when a task starts, and the badge moves aside when a step lands under it. (macOS and Windows) (#432)

### Fixed

- A task sent right after OpenSkydive opens, such as "open Calculator and work out 128 × 46", no longer ends with "Calculator was not found on this computer": OpenSkydive now looks in the app list it kept, or waits until it has read which apps you have. (Windows; the same rule on macOS)
- When OpenSkydive refuses to work in an app, its answer now says why, instead of describing a step that never ran. (macOS and Windows)
- Opening the voice or model menu in the command bar no longer makes the two buttons under the bar flicker, and the arrow turns as the menu opens, as on macOS. (Windows) (#434)
- **Ready sooner after opening**: on Windows, OpenSkydive no longer waits about 23 seconds after it opens before it starts working, also after an update. Signing in from the website in that time no longer ends on a page that cannot connect. (Windows)
- Interrupting a drawing (a new instruction or Stop) no longer leaves the left mouse button held down; the pointer and the window you were in come back. (Windows) (#399)
- Signing in from the website now also works when your computer's proxy setting lets the browser through but not OpenSkydive: after a failed try, OpenSkydive tries once more without the proxy. (macOS and Windows)
- Signing in from the website no longer fails when you turn a VPN or proxy off (or on) after OpenSkydive started: the app now follows the change on its next try instead of reporting that it could not reach the server. (macOS and Windows)
- Browser clicks wait for the target to settle, keep fractional coordinates, respect modal dialogs and report disabled controls. Open shadow roots and nested same-origin frames now support element lookup, point annotations and password focus checks. Closing or crashing an attached tab ends its pending commands promptly.

## [v0.1.90](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.90) - 2027-01-02

### Improvements

- **Cleaner glass edges.** The command bar, its buttons, menus and cards now have one fine, even edge, instead of a thick bevel with bright corners on Windows and a dark outline on the Mac. On Windows, the highlight no longer follows the pointer around the edge. On the Mac, a menu's edge appears once the menu has opened clear of its button.

## [v0.1.89](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.89) - 2027-01-02

### Fixed

- **Ready for your first request.** A task sent right after OpenSkydive opens, such as "open Calculator and work out 128 × 46", no longer ends with "Calculator was not found on this computer". OpenSkydive now uses the app list it kept, or waits until it has read which apps you have. (Windows)

## [v0.1.88](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.88) - 2027-01-02

### What's New

- **Watch each agent set off.** When a task starts, the command bar folds into a larger running badge, and each agent's cursor leaves it in its own colour and flies to where it works. The badge moves aside when a step lands under it, and Stop holds back the cursors that have not left yet. (macOS and Windows)

### Improvements

- **Tasks finish sooner.** When the last step is typing, a key or a click, the answer shows about 1.5 seconds earlier, as soon as a check of the screen confirms the result. (macOS and Windows)
- The command bar's glass no longer shows an older picture of the desktop around its edge, and it flies to and from the tray cleanly. (Windows)

### Fixed

- Opening or switching the voice and model menus no longer makes the buttons under the command bar flicker. (Windows)

## [v0.1.87](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.87) - 2027-01-01

### Fixed

- **Windows shortcuts in the background.** Ctrl+N and other shortcuts sent to a busy app, such as Notepad, no longer type a letter into your document. Notepad opens the new tab as asked.

## [v0.1.86](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.86) - 2027-01-01

### Changes

- Agent: split a sentence faster, connect before a spoken task, and judge only steps that ran

## [v0.1.85](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.85) - 2027-01-01

### Changes

- Agent: match a typed sentence against the app list once per run
- Windows: type and press without a port query, and plan while a sentence is split

## [v0.1.84](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.84) - 2027-01-01

### Improvements

- On Windows, OpenSkydive is ready sooner after it starts or updates.
- OpenSkydive recognises more password managers by name.

## [v0.1.83](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.83) - 2027-01-01

### What's New

- **Open a terminal or password manager by typing**: name the app in a typed request and OpenSkydive opens it or brings its window to the front. It stops there: it does not click, type or read anything inside. Spoken requests still do not open these apps.

### Fixed

- On Windows, a terminal that has just started is now recognised as being in front.

## [v0.1.82](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.82) - 2027-01-01

### Changes

- Verify covered browser clicks before claiming completion

## [v0.1.81](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.81) - 2027-01-01

### Fixed

- **Sites that redirect**: when a page you ask for sends the browser to another address, such as a regional version of the site, OpenSkydive now recognises the page that opened instead of reporting a failure.
- **Pages that fail to load**: a browser error page, such as a network error, is no longer reported as an opened page.

## [v0.1.80](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.80) - 2026-12-31

### Changes

- Agent: a page that did open in Safari, Arc or Brave no longer ends as not done

## [v0.1.79](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.79) - 2026-12-31

### Fixed

- **Honest answers after a failed open**: when a page or an app did not open, OpenSkydive checks again before it answers and no longer says it is open. It also searches instead of guessing a web address.
- **Stop on Windows**: Stop now ends a click that is being held or is still waiting its turn, and minimized apps stay minimized after you stop a typed task. Thanks to @rfdiosuao.
- **Your mouse comes first on Windows**: OpenSkydive no longer clicks while you hold a mouse button or have just moved the pointer or switched windows, and it leaves the window you switched to in front. Thanks to @rfdiosuao.

### Improvements

- **Voice on Windows**: starting the microphone no longer holds up the command bar, and a busy command bar no longer delays your keys and clicks in other apps. The bar may show "Listening…" for a moment before it names the speech engine. Thanks to @rfdiosuao.
- **Voice-direct (testers only, off by default)**: words you say while it is answering are carried out, and it asks when it did not hear a site's name clearly.

## [v0.1.78](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.78) - 2026-12-31

### Fixed

- **Opening websites on Windows**: opening the same page again in Edge or Chrome with many tabs, or in a second window, is no longer reported as a failure.
- **Calculator**: the answer is checked against the display as it was read last, so a correct sum is no longer rejected with an older number, such as "Calculator shows 0".
- **Voice-direct (testers only, off by default)**: a new spoken task is no longer mistaken for a repeat of the one before it, and Temu is no longer heard as a terminal app.

## [v0.1.77](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.77) - 2026-12-31

### Changes

- Verify the active Edge document and cancel interrupted web opens
- voice-direct duplex: "open a terminal" is refused by the judge's words too
- voice-direct duplex: the names to listen for include the terminals it refuses
- voice-direct duplex: the brain and the judge know which app and site names to listen for
- voice-direct: names for the brain and the judge to listen for

## [v0.1.76](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.76) - 2026-12-31

### Fixed

- **Voice-direct (Windows labs, off by default)**: when the voice session does not open in time, OpenSkydive no longer acts on the part of a sentence it has heard so far. In v0.1.75 this could start something you had not asked for.
- **Windows command bar text**: the text sits in the middle of the bar, with even space above and below, and no longer moves when you start typing.
- **Windows command bar on light desktops**: when liquid glass steps down to blur, the input keeps its dark background, so the text stays readable.
- **Windows liquid glass**: one slow start with a result card open no longer turns liquid glass off.
- **Dragging the Windows command bar**: letting go could close the app in rare cases; this is fixed.

### Improvements

- **Faster command bar on Windows**: it opens in about 55 ms instead of 90 ms in our tests, and the first time after a start is faster too.
- **Voice-direct (Windows labs, off by default, outside mainland China)**: OpenSkydive plans while you speak and acts sooner after you stop. It uses more credits per command than normal voice and can still mishear app names.
- **Connected coding agents**: when an agent has reached its usage limit or is signed out, OpenSkydive stops restarting it in the background every 15 minutes. Your own requests still start it at once.

## [v0.1.75](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.75) - 2026-12-31

### Fixed

- **Opening websites**: OpenSkydive now recognises that a page has opened even when its title is in another language than its address, such as a Chinese title on pinduoduo.com. Before, it could wait about 20 seconds and then report a failure.
- **Windows command bar edges**: the glass has a single clean edge, without the grey ring and jagged curves, and no faint box shows around the bar on a light desktop.
- **Signing in**: if you are already signed in, the Sign in button shows your account instead of opening the browser again (macOS and Windows).

### Improvements

- **Voice menu**: Doubao speech recognition, and Gemini Live realtime audio on macOS, are listed only once their keys are set. Set them up in Settings > Voice and Settings > Model.
- **Terminals and password managers**: OpenSkydive's own agent now declines to open more of them, including SSH clients such as Termius and PuTTY.
- **Sign-in problems**: a sign-in left unfinished when the app closed is reported at the next start with how the app ended (for example quit or crashed), so we can find the cause. No log content is sent.

## [v0.1.74](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.74) - 2026-12-31

### Changes

- Agent menu: offer only models that are set up

## [v0.1.73](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.73) - 2026-12-31

### Fixed

- **Relay errors in your language:** When adding or editing a relay in Settings > Model, input errors (name, base URL, fallbacks) now appear in the app's language: English, Simplified Chinese or Traditional Chinese. (macOS and Windows) (#442)

## [v0.1.72](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.72) - 2026-12-30

### What's New

- **Start voice mode on launch:** New option in Settings > Voice to enter voice mode automatically when OpenSkydive opens (off by default); automatically stops listening after 5 minutes without an accepted command. (macOS and Windows) (#404)
- **Concurrent tasks on by default:** Independent tasks now run concurrently by default while tasks targeting the same app take turns automatically; any existing user setting is preserved.
- **Task list & adaptive contrast:** The command bar's task list now shows other running tasks alongside its own, and task rows and the run capsule adapt text contrast to the desktop behind them. (macOS and Windows) (#418)

### Fixed

- **Voice feedback silence explained:** When voice feedback is on but a reply cannot be spoken (signed out, no plan, out of credits, offline, or synthesis error), the result card now explains why and offers a Sign in button when signed out. (macOS and Windows) (#413)
- **Minimized Notepad on Windows:** Restoring a minimized Notepad window for a background task now happens behind your active window instead of stealing focus. (#390)
- **More accurate completion & target checks:** Fixed false "done" results when creating a missing file or reading an empty Word document, and kept typing and keystrokes inside the app and document named in your instruction.
- **Spoken command handling:** Preserved the real refusal reason when a spoken reply cannot play (#416), and kept ask-first voice runs from running tools before asking you.

### Improvements

- **Clearer microphone & onboarding descriptions:** Updated the macOS microphone permission prompt and onboarding microphone row to clearly state when OpenSkydive listens and where speech is processed, with a square highlight on the stressed onboarding permission row.
- **Windows Settings > Voice filters:** Removed the "Local" chip from the Windows speech card and listed it under the "Online" filter instead of "Local".
- **Mars Voice recognition:** Reads both recognition passes of a Mars Voice take for better accuracy.
- **Diagnostics:** Usage logs now record a specific error code when a run ends unfinished.

## [v0.1.71](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.71) - 2026-12-30

### Fixed

- Spoken answers finish a long first sentence instead of stopping at a comma (#410)

### Changes

- Voice: narrow home-path fuzzy match to intermediate directories only
- Voice: fuzzy-match existing home folders and include app names in ASR phrases
- Voice clarify: narrow compound-name check and add negative tests
- Voice clarify: skip asking when heard word is part of matched app name
- Windows Calculator: parse thousands-separated display values

## [v0.1.70](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.70) - 2026-12-30

### Fixed

- Connected Agents: record WorkBuddy's executor calls as WorkBuddy (#403)

## [v0.1.69](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.69) - 2026-12-30

### Fixed

- Windows: release the mouse when a drawing is interrupted (#399)
- native: prefer instances with an accessible window in AppResolver (#395)
- Voice models: a second source on the download CDN when GitHub is slow or unreachable (#396)
- Windows command bar: handle Esc via KeyboardAccelerator and Win32 WM_KEYDOWN (#358)
- Command bar: Esc ends voice mode after clicking the bar on macOS and Windows (#358)

### Changes

- Windows: switch Word's document without taking the front
- native-win: fix the expected line in the value test
- Word's other document, line breaks in values, and the run's own windows in front
- Voice: another document of the step's own app in front is not the user switching away
- Voice: raise the document a run picked, read in the run's own binding scope
- agent: an answer that says its own work is unfinished ends as not done
- agent/sched: words that put tasks in order keep them one task
- Windows: the look shows a nested document text once; test follows the new note
- Windows: the look at a document behind reads its text
- Windows: a refused document input names the way to the document asked for
- agent/sched: split one sentence into its independent tasks, in one app too
- Windows: keep Return and Tab in order with the text typed around them
- macOS: listening for a spoken payment answer keeps its old default
- macOS: a slow Ctrl+Space opens the bar for typing
- Command bar opens ready for typing on macOS; the voice key starts listening
- Require signed Windows releases and sign application DLLs (#163)
- Marks the program can tell are wrong are fixed or named instead of reported done (#391)
- voice: tune offline VAD pre-roll from 0.8 s to 0.5 s
- voice: keep barge-in correction clauses in stripEcho unless exact echo
- voice: keep pre-roll and lower Silero VAD threshold for offline local models
- Marks read words at full size on large screens and are not called done when another window hides them (#369)
- voice early: refresh only a window text that was read at open
- voice early: the window text an untouched app shows is read once it has settled
- app-win: liquid glass never disposes its capture while a frame recreates the pool
- voice intent: on the hosted chat planner, the account's Ember judges takes
- voice intent: an early-opened lead no longer forces the take through; the judge reads action-as-topic talk
- app-win: voice trace logs each recognition result and a UI hang while it lasts
- voice: log the characters the server settled when a Mars Voice burst closes
- desk: no start-time look for this process's own tickets; cache others
- app-win: count the voice pause in audio heard; send audio from one thread
- service: event-loop stall probe behind OPENSKYDIVE_VOICE_TRACE=1
- app-win: voice timing trace behind OPENSKYDIVE_VOICE_TRACE=1
- Windows: judge the working document through dialogs, panels and the focus
- Windows: refuse input to a document its app is not working in; a voice task brings that one up
- Other windows of an app: list them, switch to one, and check every window a run changed
- open_app: a document the app already shows is not a missing file
- agent: a missing named file stays NOT DONE, and a run out of turns gets a verdict
- agent/sched: the verdict call has room past the model's thinking
- agent: a side task's task event names its cursor
- agent: a task beside another gets its own numbered cursor
- agent: schedule new words as the same task or a task beside it (agent.concurrent, off)
- voice (Windows): hand over when the echo canceller only returns zeros
- voice (Windows): keep the echo reference flowing, hand over if the canceller stays silent
- voice (Windows): native output buffer for the echo canceller, plain capture if it stops
- voice (Windows): make the echo canceller's output buffer visible from COM
- voice (macOS): echo cancellation without the system's gain control for recognizers
- voice: send voice_quiet_ms with every take, not only while the app still keeps the line
- voice (macOS): keep echo cancellation on once on; bench stops when the app or its microphone dies
- win: EchoCapture compiles without nullable warnings
- voice: cancel the computer's own voice at the microphone and keep spoken confirmations

## [v0.1.68](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.68) - 2026-12-29

### Highlights

- **Safer voice payments**: Saying yes to a payment now opens a second confirmation step where you say the amount or click Pay. Changing your order while the payment prompt is open closes the prompt, updates the order, and asks again with the new amount.
- **Smoother voice interruptions & live responses**: Steering or interrupting a spoken response cleanly ends the previous answer and starts a fresh one without session-closed errors, preserves the end of spoken answers, keeps your language and app names, and avoids exiting when a stop word is followed by a new request.
- **Exact math & reliable Calculator**: Pure arithmetic questions are answered directly with exact math; Calculator results are verified against the display, with improved operator precedence and Windows startup handling.
- **Accurate function graphs**: Hand-drawn function graphs are plotted directly from their formulas rather than approximated, handling separated formulas and hand-drawn axes cleanly.

### Improvements & Fixes

- **macOS audio**: Lowered audio ducking for other apps during macOS Realtime voice sessions.
- **Visible background work**: Typed tasks now unhide or unminimize the apps they work in without stealing focus.
- **Shortcuts**: Newly created Apple Shortcuts reliably list their actions and run.
- **Voice intent**: Improved recognition for multi-part requests and requests framed through an audience.
- **Windows stability**: Fixed a startup crash caused by glass capture starting during layout ticks.
- **Networking**: Account requests automatically fall back to a direct connection if a configured proxy fails.

## [v0.1.67](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.67) - 2026-12-28

### What's New

- **Screen marks you can read on any page.** Each mark now picks a shade of its colour that stands out against what is under it, on light pages, dark pages and green chat bubbles alike. On photos and patterns, words get a plain plate behind them and lines get a thin outline. Marks are a little thicker, and notes stay next to what they are about instead of covering the words they explain.
- **Graphs, tracks and working laid out for you.** When you ask OpenSkydive to explain a problem on screen, it now gives the values and the app draws the figure: axes with numbers and units, points at their real distances, and force diagrams with every force attached to the body. Working, figures and answers share the free space beside the question instead of running into the browser bar or over the question.
- **Fewer false "done".** A drawing that is missing, or that disagrees with the working next to it, is no longer reported as finished; OpenSkydive redraws it once.
- **Voice tasks see your main screen.** A spoken task starts with one picture of your main screen next to the window list, and another when a different app comes to the front, so it can tell what you are looking at. Password managers are blacked out before the picture is sent, and pictures are kept only for that task. When you name an app, OpenSkydive reads other windows in the background instead of bringing them to the front.

### Fixes

- Live voice answers in Chinese no longer have stray spaces between characters.
- When a new Live session's first answer comes back empty, OpenSkydive opens the session once more instead of stopping.
- Answers written on a worksheet's blanks keep one colour.
- Windows: clicks on controls in newer Windows apps (Paint toolbars, Settings drop-down lists and switches) now land; the target comes to the front for a moment and focus goes back.

## [v0.1.66](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.66) - 2026-12-28

### What's New

- **Listen on this computer first (optional).** Settings › Voice › Mars Voice has a new switch, off by default. Turn it on and, when an on-device speech model is installed, OpenSkydive listens with it first; the command bar shows "Listening · <model> · on this computer". In our tests the on-device model is more accurate for English and less accurate for mixed Chinese and English, so Mars Voice stays the default.
- **A spending cap for every task, Mars-Live included.** When a task is about to pass its per-task credit limit, OpenSkydive pauses and asks first. Reply "continue" to go on, or send a smaller task. The pause message now counts in credits, as the rest of the app does.
- **Clearer Mars Voice pricing.** Onboarding and the account page show the price per language: about 0.012 credits per second for Chinese and English, about 0.08 for Japanese, Korean and Thai, billed only while listening.

- **Voice tells talk from requests better.** Narrating what you see, or talking to an audience, no longer starts a task; a clear request after the talk starts at once, and a new task stops the previous one's spoken reply.

### Fixes

- Point-and-mark rings no longer stay on screen after a take or after voice mode ends.
- Windows: pasting the result into another app retries when a clipboard manager holds the clipboard for a moment.
- Sign-in no longer fails after you turn a VPN or proxy off while OpenSkydive is running: it picks up the current network route and tries again.
- When you ask to open a known folder (Desktop, Documents, Downloads…), OpenSkydive checks the folder the front window really shows before calling the task done.

## [v0.1.65](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.65) - 2026-12-28

### Fixed

- Windows: moving the command bar no longer leaves a stale copy of the desktop inside its glass. The bar now follows the pointer from the moment you press, shows an even frosted blur while you drag it and returns to liquid glass when you let go.
- Windows: pressing on the result card no longer makes it jump or closes the bar too early.
- Reading text on screen now respects the requested width limit, so large screens are read faster and more reliably.

### Improved

- Voice tasks run in front of you: the app a step needs comes to the front, and a step is checked before it acts. Asking for "the browser" opens your real browser.
- You can add a follow-up by voice while a task runs without starting it over; a task in another app stays in the background while you speak.
- Mars Voice sends what you said as soon as you stop talking, so replies start sooner.
- Payment confirmations tell your own answer apart from the question being read back more precisely.

## [v0.1.64](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.64) - 2026-12-27

### New

- Before OpenSkydive types or clicks in a high-risk app such as Codex, it asks you first. Choose Allow Once, Allow Always or Don't Allow; a permanent permission can be revoked in Settings. Terminals and password managers stay off limits. (macOS and Windows)
- Say "exit" (or "退出") to end voice, the current task and the command bar at once, on macOS and Windows, with the online or on-device voice model.
- Windows: a first install lets you choose the install folder, and later updates keep that folder.

### Improved

- Voice payment confirmation is stricter: only a yes said on its own counts.
- Improved how administrator windows are captured.
- Stop, Esc, collapsing the bar and the voice key now reliably end both voice and the running task; a Stop between steps no longer lets the run continue.
- When the hosted model is off, the command bar says so instead of "No agent is connected".
- Settings > Model: a failed connection test is explained in the app's language, and the raw error can be selected and copied on Windows too.
- OpenSkydive no longer clicks a window's own full screen button in an app you did not name.
- Windows: the agent knows which windows are on screen from the first step, and drawing is much faster.
- Windows: Codex installed from the Microsoft Store is recognized correctly.

### Fixed

- A task started right after the app opens no longer mistakes the previous task's end for its own.
- Windows: the app starts quickly again when an old account file cannot be read.
- Windows: uninstalling also removes files left by an interrupted setup.
- Questions that only ask about the screen or a window are recognized more broadly.

## [v0.1.63](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.63) - 2026-12-27

### Fixed

- Turning on **Use the hosted model** now takes effect at once, on Mac and Windows. Before, if you had picked a local model for the command bar and it was not running, the command bar could still say that no agent was connected after you signed in or turned the switch on. (#331)

## [v0.1.62](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.62) - 2026-12-27

### What's new

- **Opening apps by voice is more reliable.** Say the name of an app, even a nickname or a name in another language, and OpenSkydive finds it among the apps on your computer, brings it to the front and checks that it really is in front. If two or three apps could match, it asks you which one instead of guessing. Simple requests like "open", "show" or "maximize" an app now happen right away, and saying "no, not that" undoes the last window change.
- **Windows: "what's on my screen" works with administrator windows in front.** When an app running as administrator is in the foreground, OpenSkydive can now still look at the screen and answer, instead of saying it has no permission. It still never clicks or types into administrator windows.
- **More dependable clicks in background browser tabs on macOS.** Tabs that had never been shown on screen could ignore the first click; they now respond without coming to the front.

## [v0.1.61](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.61) - 2026-12-27

### What's New

- **Asks before it pays, deletes or posts.** Before a payment, a deletion, a public post or a message whose recipient or wording you did not spell out, OpenSkydive stops and asks in the command bar. Answer with Agree or Decline, by click or by voice; Stop, Esc or no answer within 60 seconds counts as Decline. macOS and Windows.
- **Onboarding:** try your first task in your own app, by typing or by voice. The permissions step points out Accessibility, the one most often missed, and its buttons stay readable over the glow.
- **Diagnostics:** Copy Diagnostic ID and Send Diagnostic Logs in the menu bar (macOS) and tray (Windows). A failed send now says why in plain words.
- **Screen marks:** boxes, rings, lines, arrows and notes land on the words or thing you named, in the kind you asked for, with notes placed by their mark and in your own words.
- **Live video:** without a key, OpenSkydive opens Settings › Model instead of failing each task. Windows sends frames the service can read, and answers state the result once.
- **macOS:** windows waiting in the Stage Manager strip can be found and used.
- **Windows:** a failed, cancelled or interrupted upgrade leaves your existing install working. Doubao's Save stays off until a key is entered and says so when Windows refuses to store the key. Screen captures are faster.
- **Faster messages when the command-bar agent cannot start:** if Antigravity is not signed in, OpenSkydive says so in about 1 second (it took about 70). If Claude Code is set to use a relay that no longer answers, it says so in 11 to 16 seconds in our Mac tests (it took about 98) and names the relay: `Can't reach Claude Code's relay <host>, so nothing changed. Change or remove that address, then try again.` The relay case has not been tested on Windows. (#302)
- Many smaller fixes to typing, voice and browser control.

## [v0.1.60](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.60) - 2026-12-26

### Fixed

- Windows: installing OpenSkydive into a folder other than the default one (for example on another drive with `/DIR=`) now works; before, the app could not find its helper and stopped. (#292)
- When you add new instructions while a task is still running, OpenSkydive no longer reports finished work as failed or ends with "Error: steered". It checks each instruction in order, treats later words as replacing earlier ones, and carries on with your new words in the same task. (#289)
- Steps that leave nothing visible on screen, such as scrolling or drawing and clearing marks, are now judged correctly, and work done in the wrong document (a new untitled tab) is no longer counted as done.

## [v0.1.59](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.59) - 2026-12-25

### What's New

- **Connect Antigravity by voice**: Say "switch to MCP mode, connect Antigravity" and OpenSkydive starts Antigravity for you in the background and hands it your tasks, just as it already does for Claude Code. If Antigravity is not installed or not signed in, OpenSkydive tells you what to do; when it is not signed in, that message can take about a minute (about 70 seconds in our Windows test) (#282).
- **Password managers stay private**: When OpenSkydive looks at your screen or saves a point shot, any password manager window is painted black first, so its contents and title never reach the model or the saved picture, on macOS and Windows (#286).

### Improvements

- **Cleaner voice input with on-device models**: Local speech models no longer return the list of app names as if you had said it (#278).
- **Change your mind mid-launch**: If you correct yourself while OpenSkydive is already opening an app you did not mean, it now quits that app (#205).
- **Faster failure messages**: When Claude Code cannot start, OpenSkydive no longer always waits the full two minutes. When Claude Code is set to use a relay that no longer works, the message still comes after about 98 seconds, and it says only that Claude Code did not connect, not why.

## [v0.1.58](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.58) - 2026-12-25

### What's New

- **Switch modes by voice**: Say "switch to MCP mode, connect Claude Code" (or "back to built-in", "use Codex", "what mode is it now") and OpenSkydive changes its own mode and starts Claude Code for you, in Chinese or English, on macOS and Windows. If no agent is connected yet, the built-in model takes the task meanwhile, so you are never locked out (#277).
- **Help when voice hears no words**: When your system speech hears sound but returns no words, OpenSkydive now shows a hint with a one-click download of a local speech model, or switches to the local model you already have and asks you to say it again, on macOS and Windows (#187).
- **Model maker marks**: Relay model cards in Settings > Model now show each model maker's own mark (#261).

### Improvements

- **One spoken summary**: When you steer a running task with more requests, OpenSkydive now speaks one summary that covers every result instead of several separate ones (#218).
- **"Which version are you?"**: Asking OpenSkydive about its version now answers with the OpenSkydive version, not the underlying model's (#262).
- **Windows browsers**: OpenSkydive checks a running browser for its debugging port once instead of every few seconds, which saves CPU while a run is open.

## [v0.1.57](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.57) - 2026-12-25

### What's New

- **On-screen formulas and function graphs**: Ask OpenSkydive to write math formulas in clear notation, draw function graphs on coordinate axes with curve labels, and place answers directly into blanks and brackets on your screen (#154).

### Fixed

- **Voice runs**: A voice request that asks for more than opening an app no longer reports done after only opening the app (#264).
- **macOS result card**: The result card now follows the command bar when it moves or resizes and moves above the bar when near the bottom of the screen, keeping command bar buttons uncovered (#254).
- **Windows window targeting**: A run now stays within the window it is working in instead of acting on another window if the original one closes, while still following same-app windows opened by the run (#243).

### Improvements

- **Doubao voice errors**: Refused Doubao voice connections now explain what to check in your key settings or model quota on macOS and Windows (#211).
- **Local oMLX server detection**: The built-in local model preset now also looks for an oMLX server on port 8000 in addition to port 8130, and displays the responding address on macOS.
- **Diagnostics**: Tool failures in the service log now record the error class and helper stage with user content redacted, and `doctor` on Windows verifies that captured frames decode properly (#236).

## [v0.1.56](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.56) - 2026-12-25

### Fixed

- WeChat on macOS: when WeChat blocks screenshots, OpenSkydive now types and sends in the chat's own window instead of guessing in the main window, and tells you how to go on rather than stopping. (#249)
- Windows: asking OpenSkydive to look at the Desktop, the taskbar or File Explorer no longer hangs for about 37 seconds, and each one opens the right window. (#244)

### Changes

- Not signed in and a task on free credits fails? The result card now says so, explains that signed-in accounts get credits back for unfinished tasks (and new accounts get a 30-day, 2,000-credit trial), and offers a Sign in button, on macOS and Windows. (#229)
- macOS: the WorkBuddy card in Connected Agents now points to the right settings file when only the mainland China edition of WorkBuddy is installed. (#248)

## [v0.1.55](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.55) - 2026-12-25

### New

- Choose what a click on the OpenSkydive icon does: start listening, or open the bar ready for typing. Just ask, for example "make the icon open typing" or "what does the icon do?". Works on macOS (Dock icon) and Windows (tray icon). Nothing changes until you ask (#53).
- Ask OpenSkydive to "draw on my screen" and it draws right on the screen, centred on the display you are using, instead of opening a drawing app. Asking it to draw in Notes, Paint or another app still works as before (#204).

### Improved

- Voice: when you use your own Gemini key and a Live answer arrives as text only, OpenSkydive now reads it aloud with Gemini speech instead of staying silent (#208).
- Voice: an answer that was interrupted no longer causes the next answer to be muted as a repeat (#208).
- Mars Live: if the server is updated in the middle of a task, OpenSkydive reconnects and carries on with the same task instead of stopping.
- macOS: if OpenSkydive's helper cannot start, the request fails right away with the reason instead of waiting about 15 seconds, and a background service left behind by a closed app is replaced automatically (#224).

### Fixed

- Spoken answers read aloud by OpenSkydive are no longer heard back and run as a new task (#204).
- macOS: the result card can now be dragged, and dragging it by a button no longer presses that button (#147).
- Windows: the result card stays where you drop it instead of jumping on the next mouse move (#147).
- Windows: fixed a crash of the command bar's glass effect when the window changes size (#148).

## [v0.1.54](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.54) - 2026-12-24

### New

- Connect OpenAI with your own API address and key. Settings › Models has a new "Connect OpenAI" button: it opens the relay form with the name, the model (gpt-6.2-sol) and the coordinates already filled in. You enter your own API address (for example OpenAI's official one) and your own OpenAI API key, then click Test connection. OpenSkydive does not include or provide any OpenAI key or address; requests go to the address you enter and are billed to your own key (#232).
- OpenAI reasoning models (GPT 6.1, 6.2 and 6.3) now work with your own key, on OpenAI's API or on a relay that serves them, and can use tools while they reason. A relay without the Responses API falls back to Chat Completions. On macOS, the command bar offers thinking levels for these models (#230, #231, #232).
- Move, lock or re-centre the command bar by asking, for example "move the bar to the top" or "lock the bar". Settings › General has "Command bar position / Reset to center" and "Lock position" on macOS and Windows. A locked bar does not move when dragged, and the bar always stays whole on its screen (#177).

### Improved

- Point marks appear only when you ask OpenSkydive to mark the screen. Clicks are not marked unless you asked for a mark or turned the switch on in Settings, and you can say "turn off click marks" or "turn on click marks" (#219).
- Windows: in the light theme, the command bar's text and icons stay readable over bright desktops (#192).
- When you pick a relay for planning, OpenSkydive uses it right away instead of its hosted model (#230).

### Fixed

- Asking for the same thing again in one conversation now does it again, instead of answering that it was already done (#234).
- OpenSkydive no longer shows its service as stopped when its sign-in file on your computer was left empty or damaged; it now reads as signed out right away and you can sign in again.
- Windows: the command bar can be dragged again (#177).
- Windows: an update no longer stops halfway while OpenSkydive's helper is still running. The installer now closes it and checks that its files are free first; if an update still cannot go ahead, your current version keeps running and the update is tried again later (#200).

## [v0.1.53](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.53) - 2026-12-24

### Improved

- Tasks finish faster. When OpenSkydive can check the result of the last step directly in the app or on disk, it answers from that check instead of asking the model once more, and steps it already knows are sent together in one turn. A failed or doubtful step, or a new dialog, stops the rest of the turn; a step that sends, pays, deletes or confirms always runs on its own (#181).
- If you added DeepSeek's official API yourself, planning starts right away: thinking is off by default for it, and you can still turn it up in the Agent menu (#221).

### Fixed

- Point marks no longer appear on every click or every "this" and "here" while OpenSkydive listens. Both point-mark switches in Settings are now off by default, and this update turns them off once; switch them back on in Settings if you want them (#220).
- Signing in works even if creating your account on the website takes longer than 10 minutes, or OpenSkydive restarts meanwhile.
- A spoken reply that would only repeat the previous one is no longer requested, so it no longer uses credits; what you hear is unchanged (#225).

## [v0.1.52](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.52) - 2026-12-24

### Fixed

- macOS: OpenSkydive can now bring an app to the front and type into it even while OpenSkydive's own window is the active one (#214).
- macOS: apps you open after OpenSkydive has started, and the app currently in front, are now recognised right away when OpenSkydive pastes or types into them.
- macOS: you can name an app in another language and OpenSkydive finds it, for example "微信" for WeChat (#212).

### Improved

- Updates download through openskydive.bot first, so networks that cannot reach GitHub's download servers (including mainland China) still get new versions. The download is checked against the same SHA-256 either way, and GitHub stays as the fallback.

## [v0.1.51](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.51) - 2026-12-24

### Fixed

- macOS voice input now hears a microphone plugged into the second (or any later) input of a multi-channel USB audio interface. Before, only the first input was used, so the waveform stayed flat and no words came through (#206).
- Windows: clicking Restart service (or any action that refreshes a Settings page) no longer moves the cursor into the sidebar search box (#190).
- Windows: notice windows now grow with their text. With a larger Windows text size, or a long message, the whole message and every button stay in view and can be clicked (#186).
- Signing in stays in place when two OpenSkydive services share one account on the same machine (#201).

### Improved

- Voice commands act faster and more safely: OpenSkydive starts on clear commands sooner, asks one short question when it may have misheard you, and never opens a terminal on a guess (#165).
- When a task reaches a step only you can do (for example a sign-in check), OpenSkydive pauses with a short waiting line and continues by itself once you are done (#165).

## [v0.1.50](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.50) - 2026-12-24

### New

- **A simpler purchase page (Mac and Windows):** the plan window is now one page with plan tabs, one plan card, your payment methods and a single pay button, with clear waiting, paid, expired and error states in your interface language. It also tells you that switching plans starts a new 30 days and that the days left are not kept.
- **Restart a stopped service from Settings (Mac and Windows):** if the local service stops, Settings › Service shows why it stopped, lets you start it again, and offers "Send logs to support…". You can also send logs with `openskydive logs` when the service is not running.

### Improved

- **Windows first-run setup fits small windows and large text:** the setup pages now adapt to small screens and large text settings. Text stays readable and wraps, anything that does not fit scrolls, and the main button is always visible.
- **Windows microphone:** when the standard Windows audio path cannot open your microphone, OpenSkydive now tries another one (WASAPI) before giving up. If microphone access is turned off in Windows privacy settings, it says so instead of reporting that no microphone was found.
- **Windows Settings › Voice:** the Mars Voice card now shows the Mars logo, as it does on Mac.

### Fixed

- **macOS: opening an openskydive:// link no longer crashes the app when it is not yet running.** A link that starts OpenSkydive now waits until the app has finished launching, then runs as expected.
- **Windows: Settings pages named by their link work.** A task that names a Settings page such as `ms-settings:display` now finds and reads the Settings window in about a second, instead of waiting 12 seconds and reporting that nothing was found. An unknown link answers right away and opens nothing.

## [v0.1.49](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.49) - 2026-12-23

### What's New

- **Each connected agent shows its own icon:** Settings › Connected Agents now shows each agent's own app icon (Claude Code, Codex, DeepSeek Harness, WorkBuddy, Cindy, OpenCode, Oh My Pi, Hermes Agent, OpenClaw, Orca and Grok Bot) instead of initials.
- **Change shortcuts by typing or talking:** tell the command bar what you want, such as which key should be the voice key, and OpenSkydive changes the shortcut on the spot. It warns you when the new keys clash with another shortcut, and you can undo the change or restore the defaults the same way. Works on Mac and Windows.
- **Windows: the voice key is now Left Alt:** to stay clear of everyday Ctrl shortcuts, the default voice key on Windows is Left Alt. If you used the old default (Left Ctrl), a one-time notice after the update explains the change and offers "Use Left Ctrl" to switch back; you can also switch back in Settings or say "change voice key back to Left Ctrl". A voice key you chose yourself is kept. Tapping Left Alt on its own does not open the menu bar or Ribbon of the app you are in.

### Fixed

- **Windows: pointing screenshots reach Orca again:** forwarding a pointing screenshot to an Orca bot or terminal failed on Windows since v0.1.36; it works again.
- **Mac: recording stops when you let go of the voice key:** if another key or device was holding the same modifier (the other Control key, Caps Lock remapped to Control, or a Karabiner virtual keyboard), letting go of the voice key did not end the recording. It now ends on the voice key's own release.
- **Sign-in survives a brief network drop:** when a VPN or proxy dropped the connection at the moment of sign-in, the sign-in failed with "could not reach the server". OpenSkydive now retries automatically and finishes the sign-in.
- **Windows: voice errors show their reason:** when the voice service refused a connection right away, Windows reported a plain disconnect; it now shows the reason.

### Improvements

- **Wider model pill:** the model pill in the command bar now fills the row, with equal gaps on both sides, so longer model names fit.
- **Windows: faster start in Notepad and Paint:** OpenSkydive starts typing much sooner in the built-in Notepad and Paint apps.

## [v0.1.48](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.48) - 2026-12-23

### New

- **Choose OpenSkydive's voice:** Settings › Voice has a new Voices list, and the voice menu in the command bar has a Voice output section. Each voice shows its name, whether it is female or male, and its style (for example Aurora, female, calm; Cedar, male, steady), with a Preview button to hear it before you pick it. Your choice is kept after a restart.
- **Switch voice by talking:** say "switch to a female voice", "switch to a male voice" or a voice's name (in Chinese, 「换成女声」「换成男声」「换成雪松」), and OpenSkydive confirms in the new voice.
- **Spoken feedback without live video:** with live video off, OpenSkydive now reads its short progress and result lines aloud in your chosen voice through your signed-in account. When the online voice is unavailable (offline, signed out, or out of credits), it stays silent and the command bar says why. It never falls back to a system voice.
- **Pause before sending:** Settings › Voice has a "Send after a pause of" slider (default 2.0 s). In voice mode, OpenSkydive waits this long after you stop talking before it sends, so a short pause no longer sends half a sentence.
- **Onboarding:** the permission and setup pages have a cleaner left-hand list and card backgrounds.

### Fixed

- **The app starts again when a live video service is the only model in config.json (#158):** before, such a configuration stopped the service from starting at all; it now starts and uses the built-in model for screenshots.
- **Windows command bar glass (#149):** the command bar's glass no longer keeps showing an old copy of the desktop after windows behind it change. A dark edge can still appear briefly while the bar is being dragged; that is being worked on separately.
- **Live video answers are always spoken:** when the live video model sent an answer as text without audio (seen on Windows), OpenSkydive now speaks it in your chosen voice instead of staying silent.

## [v0.1.47](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.47) - 2026-12-22

### Fixed

- **Windows command bar black backdrop (#146):** On Windows systems where desktop capture behind the command bar returns blank frames (such as some Intel integrated graphics setups), the command bar, run badge, and output card now skip blank frames and fall back smoothly to the blurred glass backdrop instead of showing a black box.

### Improvements

- **Windows backdrop diagnostics:** Added optional glass-trace logging for skipped blank frames to help diagnose display capture issues in support logs.

## [v0.1.46](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.46) - 2026-12-22

### Fixed

- **Windows liquid-glass alignment at high display scales**: Fixed an issue where the Windows command bar, run badge, and output card showed a magnified, offset desktop backdrop with a hard-edged box when display scaling was above 100% (such as 150% or 175%) (#145).

## [v0.1.45](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.45) - 2026-12-22

### What's New

- **Delete your OpenSkydive data or your whole account from Settings.** On Mac and Windows, Settings › Account › Delete data or account… offers two choices, each confirmed twice. Delete my OpenSkydive data removes your memory, skills, uploaded logs and usage history right away, and keeps your account, purchases, plan and credits. Delete my account deletes the account and everything in it, unused credits included, after 7 days; a code sent to your email or phone confirms it, and signing in again within the 7 days cancels it. Orders stay only as anonymous billing records. Both choices sign out every device at once.

### Fixed

- **Reminders: a new reminder goes to the list you have open.** With a list open in Reminders, asking OpenSkydive to add a reminder now adds it to that list, in any app language, instead of a list named "Reminders" or the default list. When the open list cannot be used (a smart list such as Today, or two lists with the same name), the reminder goes to the default list and the answer says which list. More ways of asking, such as "新建一条提醒" or "加个提醒", now reach the Reminders tool directly.

## [v0.1.44](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.44) - 2026-12-22

### Fixed

- **Windows: turning a browser back on from the command bar works smoothly.** When a task stops because a browser is turned off in Settings › Browsers, the "Turn On <browser>…" button now stays on the result until you use it instead of fading away after 20 seconds. One press opens the confirmation right away, the result no longer covers the confirmation, and the button disappears once the browser is on.
- **Windows: Settings switches work with screen readers and the keyboard.** Every switch in Settings can now be found, read and flipped by screen readers and other accessibility tools, and with Space or Enter.

## [v0.1.43](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.43) - 2026-12-22

### What's New

- **Saved passwords, filled safely:** OpenSkydive never types a password into a password field itself. When you ask it to sign in somewhere, it fills the password you saved in the macOS Keychain or the Windows Credential Manager under that site's address, only into the password field that has the focus, and the password never reaches the AI model, logs or history. On Windows you confirm each fill once in a dialog; on a Mac the Keychain asks you itself.
- **You decide whether connected agents may use your browsers:** agents that connect to OpenSkydive over MCP (Claude Code, Cursor and others) can click and type in your browsers only after you allow it once in **Settings > Browsers > Let connected agents control browsers**. You can turn it off there at any time. The command bar itself needs no such permission.

### Improvements

- **Browser core for other tools:** the web-page engine inside OpenSkydive (`src/web-core`) can now drive a page through a browser endpoint another tool hands it, not only through the browser's own port. Nothing changes in how you use OpenSkydive.

## [v0.1.42](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.42) - 2026-12-22

### Fixed

- **Long answers:** when an answer reaches the model's output limit, OpenSkydive now asks the model to continue it instead of showing the cut-off text as complete.

### Improvements

- **No more system voice:** spoken feedback no longer uses the speech synthesizer built into macOS or Windows. With live video on, you hear the live model's own voice (Gemini Live, Mars-Live or Doubao Seed-Realtime). Otherwise OpenSkydive stays silent, and the command bar tells you why when it is open. The speaker button, Settings > Voice and saying "别说话了" still turn voice feedback off.

## [v0.1.41](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.41) - 2026-12-22

### Fixed

- **Windows command bar:** opening and closing the command bar no longer stutters, and its backdrop keeps up.

### Improvements

- **Lighter on macOS:** OpenSkydive now runs its AppleScript and JavaScript for Automation steps in one long-lived helper process instead of starting a new `osascript` process each time. On a test Mac, the processes it started during a set of everyday tasks fell from 100 to 4. The system's window server also built up stale connections about a third more slowly, and the tasks finished slightly faster.

## [v0.1.40](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.40) - 2026-12-22

### What's New

- **A pen on your screen.** Ask OpenSkydive to circle, underline, box, tick or point an arrow at something ("circle where my mouse is", "圈出这里", "draw an arrow at this"), typed or spoken: it draws in red right on your screen for a few seconds, without moving your mouse, clicking or taking focus. It can also draw freehand strokes.

### Fixed

- When a task cannot be finished, the whole message is now in the language you used, not half in the app's interface language.
- Windows: Alt+F4 on the command bar hides it instead of closing it for good, so the shortcut still brings it back.
- Windows: the "service offline" label under the command bar is no longer cut off.

### Improvements

- The voice and model buttons under the command bar fit their text on Mac and Windows, with no empty gap before the arrow.

## [v0.1.39](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.39) - 2026-12-22

### What's New

- **Browser control on by default:** OpenSkydive can now work in your web browsers without extra setup. Each browser has its own switch in **Settings › Browsers** (macOS and Windows), and when a browser is turned off the command bar offers to turn it back on. Password managers and terminals are still never controlled. Chromium browsers with remote debugging enabled get a faster route that clicks page elements directly in a background tab.
- **Faster everyday tasks in built-in apps:** Common requests now finish in a few steps instead of many: switching Dark/Light mode, listing and batch-renaming files, reading PDFs, adding and completing Reminders, creating and running Shortcuts, writing Numbers, Pages and TextEdit documents, jumping to a moment in a QuickTime video, and updating Keynote charts.

### Fixed

- **Windows Settings › Browsers after start-up:** The page now waits for the service to finish starting instead of saying the service is not running.
- **Sign-in links that never return:** If a sign-in link opened in the browser never comes back to the app, OpenSkydive now reports it so the problem can be investigated, rather than failing silently.

### Improvements

- **Quicker screen reading:** Each step reads the window and takes its screenshot at the same time, skips redundant reads, and encodes images natively, so runs feel noticeably snappier.
- **Key sequences:** Several keys, with repeats, can now be pressed in one step.

## [v0.1.38](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.38) - 2026-12-22

### Fixed

- **Signing in behind a proxy or VPN (#116):** OpenSkydive now uses the system proxy (Windows Internet Settings, macOS network proxies) or `HTTPS_PROXY`, so a sign-in that works in the browser also finishes in the app. If the app still cannot reach the server, the sign-in page says so and suggests letting the proxy or VPN cover other apps (system proxy or TUN mode). Set `OPENSKYDIVE_PROXY` to a proxy URL, or to `off`, to override.
- **Settings on Windows with a hand-edited config (#113):** Opening Settings no longer closes the app when `config.json` repeats a key; the last value wins, as in the service.
- **"Close the browser":** Asked to open or close "the browser" without a name, the built-in agent now uses your default browser (or the only one open) instead of guessing, and asks which one when several are open.

### Improvements

- **Sign-in diagnostics:** A sign-in that does not finish leaves one line in the service log naming where it stopped (the link, the website, the network or the code exchange), and the sign-in page reports the failure so we can find and fix such problems without asking you.

## [v0.1.37](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.37) - 2026-12-21

### Fixed

- **Model switching in Settings › Model (#45):** Picking a local or OpenRouter model in **Settings › Model** now automatically turns off the hosted model so your chosen model takes effect right away. You can switch back to the hosted model at any time from the hosted card on macOS or the hosted toggle on Windows.
- **Closing apps with confirmation prompts on Windows (#102):** When closing a Windows app that asks to save or confirm before quitting, OpenSkydive now leaves the confirmation dialog on screen instead of cancelling and re-triggering it, and avoids repeating the quit request so the agent can answer the prompt directly.

### Improvements

- **Faster agent runs (#105):** Clicking standard buttons, fields, and menu items now skips unnecessary canvas screenshot checks, and OpenSkydive automatically verifies changed apps before finishing instead of spending extra model turns to re-observe.

## [v0.1.36](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.36) - 2026-12-21

### What's New

- **Voice feedback**: OpenSkydive tells you out loud that it is on it, says when it moves to another app, and reads you the result. Talk over it to interrupt, say "stop talking" to mute it, or use the new speaker button in the command bar (Mac and Windows).
- **Act while you speak**: say "open Calculator, then…" and the app opens while you are still talking, so the rest of the task starts sooner.
- **Point shots**: say "this" or "here", or click while listening, to take a screenshot of what you point at, marked and numbered with your words. Shots stay on your computer and are sent on only when you ask.
- **Refunds for unfinished tasks**: when a task cannot be finished, the credits it used are refunded and the result card says how many.
- **Find a reply again**: a result now stays on screen for up to 60 seconds, and "what did you say?" or "say that again" brings back the last reply.
- **Mars Voice keeps working offline**: when Mars Voice cannot answer (offline, out of credits, slow), your take moves to a voice model that runs on your computer. Qwen3-ASR and X-ASR are now in the model list.
- **Liquid glass on Windows**: the Windows command bar uses a refractive glass look, with easy-to-read result cards.
- **Browsers are not controlled**: for safety, OpenSkydive no longer clicks or types inside web browsers (Safari, Chrome, Edge and others), as it already promised for password managers and terminals. Opening web pages and searching the web work as before. A per-browser opt-in is planned for a later release.

### Fixed

- A task that could not be finished never shows as done: when another agent drives OpenSkydive (Antigravity on Windows, Claude) and a step is refused or left unfinished, the card says why and that no credits were charged.
- Web searches and websites open straight in the browser, and a search typed into the address bar but never loaded no longer counts as done.
- "Delete the duplicate photos" now really deletes them, and an answer like "nothing to delete" is checked on screen first.
- Numbers: typing goes into the cell you clicked. Shortcuts: text that ends with a new line lands in the right field.
- Windows: clicking the tray icon no longer closes the command bar right after it opens.
- Windows: the "Update ready" banner is one dark rounded card, with no white edge in dark or light mode.
- Windows: the Permissions page keeps focus on its Re-check button, and the glass never shows a stale copy of the desktop.
- OpenSkydive never types into or clicks in apps marked high-risk, on any backend.
- Contact Support shows OpenSkydive's own support avatar.

## [v0.1.35](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.35) - 2026-12-21

### Improvements

- **Clear reasons when your model fails.** When the model you picked can't finish a task, the command bar now says exactly why (out of quota or balance, invalid key, timed out, local model server not running, no connection, unknown model name, rate limited) and what to do next. The task is no longer moved to the cloud model behind your back, so it never costs credits.
- **Free cloud takeover for unexplained errors.** If a model fails without giving a reason and "Use the hosted model" is on, the cloud model finishes the task and its part is not charged (within a daily allowance).

## [v0.1.34](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.34) - 2026-12-21

### Fixed

- Asking OpenSkydive to just open an app ("open Calculator") now brings that app to the front instead of starting it hidden behind your current window. Requests that work inside an app still run in the background as before. (#59)

### Changes

- The page you return to after signing in to your OpenSkydive account now shows the same animated scene as the app's welcome screen.

## [v0.1.33](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.33) - 2026-12-20

### What's New

- **Works right after install, no account needed.** The default model is now the hosted Mars-2.0 Flare, so a new install can do tasks at once. Without signing in you get free credits to try OpenSkydive; when they are used up, OpenSkydive asks you to sign in, and a new account gets the free trial: 2,000 credits for 30 days. macOS and Windows.
- **Free credits on the credits strip.** While signed out, the strip under the command bar shows how many free credits are left, with a Sign in button.
- **Your own model stays yours.** If you picked a local model or added your own API key, OpenSkydive keeps using it.
- **Credits strip shows up sooner.** If the app opens before its service is ready, the strip keeps asking for a minute instead of staying empty.

## [v0.1.32](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.32) - 2026-12-20

### What's New

- **Choose how to start.** First-run setup now asks whether you want the Convenient edition (sign in and the hosted model and Mars Voice are ready) or the Geek edition (a local model or relay you deploy and connect yourself). Picking Geek shows what you need, the three steps and a shortcut to Settings › Model. A Back button on every page lets you change your mind. macOS and Windows.
- **Geek edition labels.** In Settings › Model, relays (中转站) and the local and OpenRouter models are marked "Geek edition", so you know you set them up yourself.
- **Calmer onboarding.** One accent colour plus white and grey; green only where something is set up.
- **Switch model and live video from the command bar.** The Agent menu lists every model with where it runs (Cloud, Your API key, Local) and the live video services; a pick applies at once. macOS and Windows.
- **Not stuck when your own model fails.** If your key, relay or live service fails mid-task, OpenSkydive finishes the task on the hosted model, tells you what happened and what the failed calls cost.
- **Mars Voice listens for free until you speak.** In voice mode silence is no longer sent to the cloud, and a dictation always ends cleanly.
- **Typing only where you asked.** In chat apps, OpenSkydive types a message only into the chat you named, after checking that chat is open, and stops to tell you otherwise. (#52)
- **Lighter on long app windows.** The agent now sends a much shorter description of apps with long lists, and skips a screen it has already seen, so tasks use fewer tokens and the model keeps the controls it needs in view.
- **Doubao Seed clicks land where intended.** Points the Doubao Seed model writes as `x y` are now read as coordinates instead of failing.

## [v0.1.31](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.31) - 2026-12-20

### What's New

- **Messages fade by themselves.** A finished or failed result now disappears after 5 seconds (2–10 s in Settings > General); pointing at it keeps it on screen. Sign-in and setup prompts stay until you close them. (#44)

### Fixed

- Windows: voice input no longer stops at "Windows speech unavailable". When Windows speech recognition cannot start, the command bar switches to an installed X-ASR model or Mars Voice by itself; otherwise it says exactly what to turn on (microphone access, Online speech recognition, or the language's speech recognition) in your language, with a button that opens the right settings. With microphone access turned off it now tells you instead of listening to silence. (#50)
- Windows: when speech falls back to the offline Windows recognizer, the bar says so and suggests X-ASR for better accuracy. (#50)

## [v0.1.30](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.30) - 2026-12-20

### New

- **Relays and custom APIs.** Settings > Model now lets you add any OpenAI- or Anthropic-format API endpoint (a relay or your own server), test the connection, and switch to it in one click. Keys are stored in a private file, never in your config or logs. Connected agents can add and switch providers for you over MCP. (#39)

### Fixed

- Choosing a model in the command bar menu now sticks: your own provider is no longer replaced by the hosted default. (#48)
- Windows: when another program already uses OpenSkydive's port, the app moves to a free port and restarts on its own instead of stopping. (#47)

## [v0.1.29](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.29) - 2026-12-20

### Fixed

- **Windows voice vocabulary**: entries in Settings > Voice > "Speech recognition vocabulary" now work on Windows as they do on macOS. A "heard => meant" entry (also `->` or `→`) corrects what was heard with every speech engine, and your terms also guide the rewrite of what you said. (#40)

### Improvements

- **Faster answers with live-video models**: when a live-video model (Gemini Live, Doubao) already saw an app change in its video, OpenSkydive no longer asks it to look again before answering, so results arrive sooner.
- **Doubao stays on task**: Doubao now acts on your newest request first and no longer answers with small talk instead of the result.

## [v0.1.28](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.28) - 2026-12-20

### Fixed

- Long tasks on Chinese, Japanese or Korean apps and web pages now stay compact: older screens are trimmed at the intended size instead of piling up, so each step uses fewer credits and responds faster. English pages work as before. (#37)

## [v0.1.27](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.27) - 2026-12-20

### What's new

- **Doubao Seed-Realtime for live video.** Settings > Model > Live video now has a Service picker. Besides Gemini Live, you can choose Doubao Seed-Realtime: enter your Volcengine key, and the built-in agent watches the screen in real time, speaks a short cue when it starts a reply and calls tools while it watches. Available on macOS and Windows, with the settings translated into Simplified and Traditional Chinese.

### Fixes

- **Windows: no more flickering black band in the command bar.** The status capsules (model, voice and task rows) were rebuilt on every voice update and health check, which briefly showed a black band through the capsule. They are now redrawn only when what they show changes.

## [v0.1.26](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.26) - 2026-12-20

### Fixed

- **Settings > Model no longer loses your changes (#35):** The Save button now stays visible at the bottom of the Model page while you scroll, and an "Unsaved changes" label appears as soon as you edit a field. If you switch to another settings page, close Settings or quit the app before saving, your edit (including a pasted API key) is saved for you instead of being discarded.

## [v0.1.25](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.25) - 2026-12-19

### Fixed

- **Windows command bar glass fallback (#34):** When Windows denies borderless capture or returns no glass backdrop frames, the command bar, output float, and run badge now fall back cleanly to transparent blurred glass instead of showing opaque white boxes.
- **No spurious error when canceling voice input (#34):** Stopping or canceling voice dictation on Windows now finishes cleanly without leaving a raw `UserCanceled` error banner on screen, and starting a new voice take clears any previous error state.

### Improvements

- **Lower UI lag during Windows voice listening (#34):** Reduced UI-thread layout and backdrop refresh overhead while listening so the Windows command bar stays smooth and responsive.

## [v0.1.24](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.24) - 2026-12-19

### What's new

- **One switch for each macOS permission.** OpenSkydive no longer needs a separate "OpenSkydiveNative" entry in System Settings. Turn on OpenSkydive under Accessibility and Screen Recording and everything works. If you allowed OpenSkydive before but tasks still failed with a permission error, update and they will work; an old OpenSkydiveNative entry can stay or be removed.
- The voice and agent buttons on the command bar show just an icon and a name.
- Mars-2.0 Flare and Mars Voice cards show the Mars logo; a closed dropdown no longer slips under the settings button.
- The credits strip shows at most once a day, with a clearer Top up button.
- When a task stops partway, the agent says where to pick up, in your language.
- Windows: the command bar's glass shows the desktop behind it more clearly and stays visible in screenshots.

## [v0.1.23](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.23) - 2026-12-19

### What's New

- **WeChat Pay and Alipay choice for CNY checkout**: When buying a plan in CNY and the server offers WeChat Pay alongside Alipay, both the macOS and Windows apps let you choose between WeChat Pay and Alipay before opening checkout in the browser.

### Improvements

- Pass the selected payment `method` through `/account/checkout` only when provided, preserving existing checkout behavior when the server does not advertise multiple CNY methods.
- Added localized payment chooser strings in English, Simplified Chinese, and Traditional Chinese across macOS and Windows.
- Clicking Top up from the credits strip opens the plans dialog when CNY offers a WeChat Pay / Alipay choice so users can pick their payment method.

## [v0.1.22](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.22) - 2026-12-19

### What's New

- Windows now shows the credits strip under the command bar when less than half of your credits are left, with Top up and Plans.

### Changes

- native,engine: add snapshot-scoped element tokens and capture_id
- mcp: add progressive tool discovery for app-specific and host capabilities
- service, mcp: add optional per-client tokens with per-app grants and stable denial errors
- native: add background wheel scroll via SkyLight path
- mcp: add structuredContent, outputSchema, and compatible/compact output modes
- engine: add ActionResult contract across engine, tools and protocol docs
- settings: sidebar tiles coloured by meaning, groups split by a gap
- service: add per-capability agent markdown guides at GET /guides/:id/agent.md
- docs: refresh README front page, sync zh-CN/zh-TW, and add translation coverage test
- native: make SkyLight the default input route for Electron targets

## [v0.1.21](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.21) - 2026-12-19

### What's New

- **Credits strip (macOS):** When less than half of your plan's or free trial's credits are left, a strip under the command bar shows how much remains, with **Top up** (buy more credits in the browser) and **Plans** (compare every plan). The × hides it until fewer credits are left.
- **"Is OpenSkydive free?" answered in the app and the Wiki:** Ask the command bar and it explains that OpenSkydive is free with a local model, your own key or any MCP agent; credits pay only for the optional hosted Mars models and Mars Voice.

## [v0.1.20](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.20) - 2026-12-19

### Fixed

- **Windows updates no longer come back after "Update & Restart":** clicking it now checks for a newer release first, so an "Update Ready" notice that has been waiting for hours installs the latest version, not an outdated one. While the update installs (up to a minute), opening OpenSkydive again no longer starts a second copy that offers the same update; the installer reopens the new version when it is done.

### Improvements

- Windows: the in-app updater now keeps an installer log (`%LOCALAPPDATA%\OpenSkydive\updates\setup.log`) to help troubleshoot updates.

## [v0.1.19](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.19) - 2026-12-19

### Fixed

- Windows: Local service requests now bypass the Windows system proxy so OpenSkydive connects reliably when a system proxy is enabled (#33).

### Improvements

- Windows: Added local service startup and health-check diagnostics logging to help troubleshoot startup issues.

## [v0.1.18](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.18) - 2026-12-19

### Fixed

- **Windows elevated & Administrator sessions (#32):** Windows users running on built-in Administrator accounts, with UAC disabled, or in an elevated session are no longer blocked during onboarding or preflight checks. Low-integrity, system, and non-interactive sessions remain blocked.

## [v0.1.17](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.17) - 2026-12-19

### Fixed

- **Windows push-to-talk speech recognition (#31):** Holding Left Ctrl (or your configured voice key) to speak in the Windows command bar now flushes and sends your spoken command on key release even when no partial transcript appeared yet, and enabling Listen on Open no longer overrides push-to-talk.
- **Bounded token usage on large-context models (#30):** Multi-run command-bar threads on large-context hosted or bring-your-own-key models now keep working memory within a fixed budget, pruning stale screenshots and superseded app states instead of letting per-turn token and credit consumption grow unbounded.
- **Localized command-bar "no agent" message (#29):** When using MCP-agent-only mode without a connected command-bar agent, macOS and Windows now show a localized, platform-appropriate message guiding you to connect an agent or switch to Auto / Built-in planner.
- **Connected MCP clients shown immediately (#28):** MCP clients (such as WorkBuddy) now appear in Settings › Connected Agents with a Connected badge as soon as they connect, without waiting for their first tool call.

### Improvements

- **More reliable background text fields and inline controls on macOS:** Inline parameter tokens and toolbar or single-line text fields in SwiftUI and Catalyst apps (such as Shortcuts) now accept clicks and commit typed text on Return reliably in the background.

## [v0.1.16](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.16) - 2026-12-19

### Fixed

- **Starts on every Mac (#27):** On some Macs the app stayed at "Looking for the service…" and sign-in failed with "Could not connect to the server." OpenSkydive now starts its background service by itself whatever the state of your home folder, settings file or network port, with no setup needed. While it starts, the Account page waits and explains in plain words instead of showing an error.
- **Spoken feedback (#26):** Optional spoken feedback on macOS and Windows.
- **Live video (#25):** Hosted live video (Mars-Live 1.0); live planners act before they answer.

### Improvements

- Voice can go straight to the running agent through Gemini Live.
- Opening an app by name opens the app itself, not a hidden helper with the same name.
- Clicking a cell in a list row selects that row.
- Opening a file that is still being saved waits briefly instead of failing.
- The voice key offers Left and Right Option/Alt; Windows honors the picked key.
- On Windows the agent cursor matches the macOS companion.

## [v0.1.15](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.15) - 2026-12-18

### Fixes

- **Onboarding sign-in returns to onboarding (#24):** Clicking **Open OpenSkydive** after signing in from onboarding page 2 now brings the onboarding window forward and updates its status immediately instead of opening Settings on top of it. Sign-ins started from Settings still return to Settings.
- **Active model in tray and menu bar (#23):** The Windows tray status line and macOS menu bar status line now show the model the command bar actually runs (such as hosted `Mars-2.0 Flare`, a live video model, or an MCP agent) rather than the default local vision model.

### Improvements

- **Windows command bar motion:** Command bar cards now grow out of their capsule and the bar flies out of the tray icon.
- **Typing trailing keys:** `type_text` now presses Tab or Return when a value ends with an escaped tab or newline.

## [v0.1.14](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.14) - 2026-12-18

### Changes

- **Higher-quality drawing on hosted models:** Drawing tasks now plan at high reasoning on hosted models (such as Flare), producing noticeably cleaner and more accurate drawings.
- **Cleaner onboarding sign-in:** Onboarding page 2 on macOS and Windows no longer references `marsdata.ai` in the sign-in copy.

## [v0.1.13](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.13) - 2026-12-18

### Changes

- **Out-of-the-box 5-page onboarding (macOS & Windows):** Unified 5-page first-run onboarding on both platforms with preflight readiness checks, live voice tryout, automatic text fallback when no microphone is available, and clean demo subtitles.
- **Settings Connect & Model cards:** Connect cards include a setup prompt for each agent, model cards include local setup, and Contact Support opens the support chat directly (with "OpenSkydive 客服" header on Windows).
- **macOS controls & reliability:** Tapping the voice key during a run stops the task and voice mode, ⌃Space closes the command bar cleanly without reopening it in listening mode, repeated `press_key` sends all repeats in one helper op, and the native helper skips reading movie/sound window contents.
- **Windows UI parity:** Aligned Agent capsule layout, name tags, shortcuts demo, and support labels with macOS.

## [v0.1.12](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.12) - 2026-12-18

### Changes

- **Localized Windows app launch (#21):** Windows can now open apps requested by English name on localized systems (e.g. Calculator on Chinese Windows), and `open_app` no longer reports success when nothing opened. Also removed macOS `com.apple.*` examples from Windows tool descriptions and added a clear Node 22 requirement message for Live mode on Node 20.
- **Windows Live video settings layout (#22):** Removed the extra empty row under "Live model" in Settings › Model › Live video when the API key hint is hidden.
- **Account & plans improvements:** Free trial is shown before purchase options in the plans dialog, remaining credits and plan end dates ("ends" rather than "renews") are shown clearly, one-time notices are not repeated, and hosted runs require app approvals before running.

## [v0.1.11](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.11) - 2026-12-18

### Changes

- **Localized macOS drawing & foreground actions (#19):** Resolved macOS app names to bundle identifiers before foreground checks, window lookups, canvas clicks, and AX element lookups, fixing drawing failures on Chinese and other non-English macOS installations (such as Apple Notes reporting `备忘录`).
- **Canvas detection and drawing fit:** Automatically locates the drawing canvas, reports its bounds to the planner, and fits figures that extend outside the canvas for higher-quality drawings on Windows and macOS.

## [v0.1.10](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.10) - 2026-12-18

### Changes

- **Live video settings (#18):** Added Settings › Model › Live video (Gemini Live switch, Gemini API key, Live model) on macOS and Windows, with an enabled Live planner taking priority over the hosted model.
- **Realtime session hardening:** Added a 45 s silence nudge and dropped interrupted partial text in `realtime.js`.
- **macOS service restart:** Fixed "Save and restart service" turning grey after one restart in `ServiceSupervisor`.

## [v0.1.9](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.9) - 2026-12-18

### Fixed

- **macOS first-run onboarding TCC prompt (#15):** Prevented the background lifecycle doctor check and native helper `frame`/`hash` ops from probing Finder windows before Screen Recording is granted, eliminating the stray macOS Screen Recording ("录屏") prompt that appeared while granting Accessibility on onboarding page 2.
- **Localized DragHelper docking:** Matched System Settings by bundle identifier (`com.apple.systempreferences`) so the drag-to-grant helper docks properly on non-English macOS locales as well.

## [v0.1.8](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.8) - 2026-12-18

### Fixed

- **macOS Screen Recording after Quit & Reopen (#16, #17):** Stopped and refreshed the bundled `OpenSkydiveNative.app` helper on app quit/relaunch, when Screen Recording flips to granted, and once automatically on a stale `permission: screen-recording` error so fresh installs never get stuck on a pre-grant helper process.
- **macOS permissions flow (#15):** Opening Screen Recording or Accessibility permissions from onboarding or Settings now goes directly to the matching System Settings pane with the drag helper, without spawning redundant macOS system alert panels behind System Settings that remained visible after Quit & Reopen.

## [v0.1.7](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.7) - 2026-12-18

### Fixed

- **macOS crash on Macs without a microphone (#12):** Prevented `AVAudioNode.installTap` from throwing an uncaught Objective-C exception inside a Swift Concurrency task when no audio input device (or a 0-channel input format) is present, which corrupted main-thread actor isolation tracking and caused subsequent crashes in SwiftUI and callbacks. Opening the command bar on a Mac without a microphone now stays ready for typing instead of auto-starting voice input.

## [v0.1.6](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.6) - 2026-12-18

### Fixed

- **macOS stability & permissions (#12):** Fixed SIGSEGV crashes on macOS 26.6.2 under `MainActor.assumeIsolated` across timers, notifications, hotkeys, and event callbacks; eliminated unwanted macOS Input Monitoring / Accessibility prompts on launch; stopped requiring Microphone before exiting onboarding; and persisted the current onboarding page across Quit & Reopen after granting permissions.
- **Windows sign-in & first-run (#9, #10, #11, #13):** Added Settings › Account sign-in with hosted Mars models and Mars Voice as defaults, localized signed-out replies with a Sign in button, added direct API key paste fields on both Windows and macOS (stored in Credential Manager / Keychain), and switched the Windows command bar default shortcut to `Ctrl+Alt+Space` (avoiding Microsoft Pinyin's `Ctrl+Space`).

### Changes

- Designed macOS DMG install window with a drag-to-Applications arrow.
- Windows Left Ctrl tap during a run stops the run and reopens the command bar listening (matching macOS).
- Added Skills and Memory settings panes (unlocked on sign-in).
- Improved background list-item selection, double-click, and canvas click accuracy in the native macOS executor.
- Fixed Windows Agent menu first-click selection, Plans dialog sizing, and Settings field focus styling.

## [v0.1.5](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.5) - 2026-12-18

### Changes

- agent: the verdict does not count an option offered as applied
- draw: round gentle bends with a Catmull-Rom spline before the pen draws
- native: a click on a list item's name selects its row; focus must take; a focused control is pressed
- app: add macOS and Windows automatic update download and restart
- agent, docs: a draw opens a toolbar button hidden in a narrow window's overflow pop-up
- agent: blind part-by-part verdict; a repeated claim never overrules NOT DONE
- executor: select canvas objects and pick pop-up menu items in background apps

## [v0.1.4](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.4) - 2026-12-18

### Fixes

- Windows: the text fields in Settings → Model can be edited again (#7). The window still opens without grabbing focus.
- Voice: Doubao 2.0 speech recognition accepts an API Key from the new Volcengine console, as well as the legacy App ID and Access Token (#8).

## [v0.1.3](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.3) - 2026-12-17

### Changes

- windows: a take that falls back to Windows speech says which engine was not ready
- windows: a blank window frame is marked, and observe tells the model so
- voice: model downloads fall back to npmmirror and fail clearly when a source is too slow
- native: restore window-targeted NSEvent clicks so occluded SwiftUI/AppKit windows receive coordinate clicks
- windows: the command bar no longer waits forever after a model change
- agent: replay finished runs on /events, send Last-Event-ID, emit thinking status
- native,agent: fix background SwiftUI/remote-view clicks, disabled menu shortcuts, modal-sheet typing and AX truncation
- config: keep active provider synced on rename and recover on startup
- agent: a typed table always ends with Return, so its last cell is committed
- agent: escaped table separators become real ones; canvas objects are selected, not re-inserted; no "blocked" answer without a look
- agent: open_app finds an app by name when its bundle id is unknown; past blockers are looked at again
- agent: a table goes into a spreadsheet in one type_text, every row ended by Return
- executor, agent: follow a window a click opened, focus a clicked text field, no stale "done" from memory
- telemetry: screen-locked and not-found executor answers get their codes; server queries for traces
- executor: a bundle id shared by several app copies goes to the copy LaunchServices opens
- act: click an element by its ID or name; Windows clicks wait for our own card
- agent: a verdict before "done", 0-1000 clicks for norm1000yx planners, the screen named at start
- telemetry: trajectory entries without a turn number are dropped, not sent as turn 0
- telemetry: local run traces, run trajectories and install-path events
- app-win: the output card wraps a long result like the Mac, and its window grows to fit
- app: the output card's panel follows the text's laid-out height, so long results stay inside the glass
- app: the command bar draws at the scale its panel was sized for; dropdown cards match their capsule

## [v0.1.2](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.2) - 2026-12-17

### Highlights

- **Several cursors at once on Windows.** Agents now drive different Windows apps at the same time, each with its own named cursor, as on the Mac. Five cursors working in five windows finish in about the time of the slowest one instead of one after another.
- **Voice input models.** Pick a voice model right from the command bar or in Settings > Voice: Whisper, SenseVoice and Parakeet run locally (download them in Settings), and Mars Voice, your account's cloud model, is used once you sign in. All of this works on Windows too, including PCs without Online speech recognition and Chinese-language PCs.
- **The command bar works without a local model.** With no local model installed, your words go to your connected agent.
- **The planner checks its own work** before it reports done, sends smaller screenshots, and retries when the connection to its model drops.

### Fixed

- A clear message when a planner model name is empty or its server cannot be reached, naming the provider, the URL and the cause (#5, #6).
- macOS: background scrolling, picking a window that sits off screen, screen capture errors and key routing.

### Other changes

- WeChat: a plan can name the chat window it sends to, and WeChat input runs in the foreground (WeChat comes forward, then your previous app, pointer and clipboard return).
- Settings > Voice shows voice models as cards with filters and settings inside each card.
- The voice vocabulary is an editable Replace / With table.
- Agent cursors sway, glow in their colour and fade in and out.
- Windows: the command bar has no white box in light mode, onboarding fits high-DPI displays, and planning prompts use Windows key names (ctrl+).
- New product documentation and a Wiki on the website in English, Simplified and Traditional Chinese.

## [v0.1.1](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.1) - 2026-12-17

### What's New

#### Command Bar & Voice
- **Compact run indicator and output bubble:** While a task runs, the command bar collapses into the OpenSkydive mark and a small status capsule. Replies appear in a thought bubble with streaming wrapped text in both text and voice modes.
- **Quick interrupt with voice key:** Pressing the voice shortcut during a run stops the current task and reopens the command bar ready for either voice or typing.
- **UI polish and fixes:** Refined the companion mark appearance in dark mode and fixed an issue where a stray close on a hidden command bar prevented it from closing properly afterward.

#### Live Video
- Streams live video of the target application window into Gemini Live sessions while a task is working on an app.

#### Windows
- **Per-user Windows installer & auto-update checks:** Introduces `OpenSkydive-Setup-0.1.1.exe`, which installs without administrator rights, stops running components cleanly before upgrading or uninstalling, and checks for new releases automatically.
- **macOS-matched command bar:** Adds the translucent glass command bar with voice glow, compact run indicator, and output bubble on Windows.
- **Chinese IME & reliability fixes:** Improves command bar shortcut handling for Chinese Windows users, hardens the Windows service and native helper, and restricts local account token files to the current Windows user.

#### Account & Reliability
- **Automatic plan activation:** Watches completed checkouts and enables your plan automatically once payment succeeds.
- **Run history:** Signed-in devices record basic run activity (task, target app, and outcome).
- **Screen-lock detection (macOS):** The native helper now reports when the Mac is locked or switched out instead of stalling.

## [v0.1.0](https://github.com/Mars-CRM-Agent/OpenSkydive/releases/tag/v0.1.0) - 2026-12-16

First release of the macOS app: a Dock and menu bar app that hosts the OpenSkydive service, owns its permissions and gives you a command bar for the built-in agent.
