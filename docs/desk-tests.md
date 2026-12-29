# Desk tests on the Windows test PC

A desk test drives real apps on the shared Windows test PC: it needs the desktop, so it waits for the desktop lock,
and it must leave the desktop as it found it. `test/desk/` is the one template for such tests. The shared parts are
written once there; a test adds only a plan (its steps) and the PowerShell functions those steps call.

New desk tests use the template. An older ad-hoc script moves to it the next time it has to run; nobody rewrites old
scripts just to migrate them, and none are deleted.

## Layout

| File | What it does |
|---|---|
| `test/desk/run.js` | the runner: checks, copies the code to the test PC, runs each desktop batch under the lock, reports every step |
| `test/desk/plan.js` | the plan format: load, fill `{VARS}`, expand takes, pick features, cut batches of at most 20 minutes |
| `test/desk/pslint.js` | static PowerShell checks (below) |
| `test/desk/gate.js` | the checks a plan must pass before it may queue |
| `test/desk/report.js` | step reports through `hostq test` (a missing or failing hostq never stops a test) |
| `test/desk/steps.sh` | the same step reports for any other desktop script, in two lines (below) |
| `test/desk/remote.js` | `win-ps`, `win-lock` and copies to and from the test PC |
| `test/desk/compare.js` | compares a run with an earlier run, take by take, on verdicts |
| `test/desk/win/lib.ps1` | shared PowerShell: children started and stopped by pid and start time, other windows hidden and restored, front and topmost, stills, GPU screen recording, OCR, memory, waits |
| `test/desk/win/entry.ps1` | runs one batch on the test PC: preflight, setup, steps, teardown, clean-up; also `-Mode stop`, `selftest`, `check` |
| `test/desk/suites/<suite>.json` and `.ps1` | one plan and its step functions per test |

## Running a test

```sh
node test/desk/run.js test/desk/suites/voice-direct.json --vars ~/desk-vars.json --check     # checks only
node test/desk/run.js test/desk/suites/voice-direct.json --vars ~/desk-vars.json              # the whole test
node test/desk/run.js test/desk/suites/voice-direct.json --vars ~/desk-vars.json --only calc  # one feature or step
node test/desk/run.js test/desk/suites/board-draw.json --var SHA=ac6d7dc9 --only score        # one step that needs no desktop
```

`--vars` names a local JSON file with the machine-specific values a plan lists under `needs` (folders on the test
PC, the account file, ffmpeg). Keep it outside the repository: paths and account files are private. `--var K=V`
adds or overrides one value. `--only` takes step names, features or step numbers, comma separated.

The runner works in this order:

1. Static checks on this Mac (below). Any problem: exit 2, nothing queued, nothing reported.
2. The code is copied to `{WIN_ROOT}\{RUN_NAME}\code` on the test PC, one copy per run, so a later edit never changes
   a running test. `entry.ps1 -Mode check` parses every script and reads the plan's `stills` with Windows OCR, and
   `-Mode selftest` checks that a child and its grandchild started through `Start-DeskProcess` are both stopped.
   Both run in session 0 without the desktop. Any problem: exit 2. `--check` stops here.
3. `hostq test plan` registers the steps; then each batch runs. A desktop batch waits its turn under
   `win-lock run` and gives the lock back within its worst case (at most 20 minutes, setup and teardown included); a
   batch that needs no desktop runs in session 0 without the lock. Events are read every 20 s and reported.
4. Each batch folder and the run's `out` folder (takes, stills, recordings) are copied back to `--out` (default `$TMPDIR/desk-runs/<run>`); `results.json` holds
   every step and the run's outcome.

Exit codes: 0 every step passed or ran; 1 a step failed or was void; 2 refused by a check; 3 the run could not start.

## The plan

```json
{
 "suite": "voice-direct", "platform": "win", "sound": false, "about": "what the test shows",
 "script": "voice-direct.ps1", "files": ["helper.js"],
 "needs": ["CHECKOUT", "SHA", "WIN_ROOT"], "vars": {"PORT": "18796"},
 "preflight": {"min_free_gib": 1, "leftovers": ["*{WIN_ROOT}\\voice-direct-*"],
               "build": {"checkout": "{CHECKOUT}", "sha": "{SHA}", "exe": "{CHECKOUT}\\app.exe", "source": "app"},
               "visible": {"call": "Open-Page", "args": {}, "text": "多边形", "close": "Close-Page", "close_args": {}}},
 "fixtures": [{"ocr": "../fixtures/page-ocr.json", "text": "多边形"}],
 "stills": [{"png": "{STILL}", "text": "多边形"}],
 "setup": [Step], "steps": [Step], "teardown": [Step],
 "each": {Step without name}, "takes": [{"name": "calc", "feature": "calculator", "args": {"Take": "calc"}}],
 "after": [Step]
}
```

`sound` is required: `true` when the test plays or records real sound in the room (speaker or microphone), so the
run also queues for the studio room lock (`win-lock run --sound`); `false` when it is silent, including audio fed to
the service as a file (`--silent`, never waits for the room). win-lock no longer has to guess it from the words.

A step is one row of the test's checklist:

| Field | Meaning |
|---|---|
| `name` | short and stable, without a version (`--sha` carries the version, so step durations add up across runs) |
| `call`, `args` | the PowerShell function in the suite script and its named arguments; `{VAR}` is filled from `vars` |
| `expect` | what passing looks like, in words |
| `est_s`, `max_s` | expected and worst-case seconds; batches are cut on `max_s` |
| `rerun` | whether the step can run again alone (`--only`) |
| `desktop` | whether it needs the desktop; `false` steps run in session 0 without the lock |
| `feature` | optional; `--only <feature>` picks every step of it |
| `optional` | optional; a failing optional step does not stop the steps after it |

`each` and `takes` write a repeated step once: each take is `each` with its own `name`, `feature` and `args`. `after`
steps come after the takes (scoring, say). Steps are numbered in that order; the number is `plan_seq` in hostq.

A step function returns `@{ result = 'pass'|'fail'|'void'|'skip'|'done'; note = '…'; evidence = '<path>' }`. `void`
means the run could not judge (the service did not start, no time left); `done` means it ran and is judged later.
A function that throws is `void`. A function that returns anything else is `done`.

## The shared parts

Steps call these from `lib.ps1` instead of writing their own:

- `Start-DeskProcess` starts every child and records its pid and start time; teardown stops exactly those and
  their descendants (`Stop-DeskOwned`), never a process of another test or of the person at the PC.
- `Hide-DeskOthers` hides every other top-level window and records it; `Restore-DeskWindows` shows them again, also
  after a timeout. `Set-DeskFront -Topmost` and `Close-DeskWindow` place the test's own window.
- `Save-DeskStill` saves a screenshot; `Start-DeskRecording` and `Stop-DeskRecording` record the screen with ffmpeg
  `ddagrab` and `h264_nvenc` (GPU).
- `Test-DeskText <png> <text>` reads a still with Windows OCR and matches the text with spaces removed.
- `Wait-DeskUntil { condition } <seconds>` polls; `Get-DeskMemory` reads free memory.

The preflight in `entry.ps1` checks free memory, stops leftovers of earlier runs of the same test, checks the build
(git HEAD, and an exe no older than the last commit to `build.source`). When `visible` is given, it then hides other
jobs' windows, runs the setup steps (the window may need a server that setup starts), opens the test's window and reads
it back with OCR. A failed makes every step of the batch `void`, so an environment problem never reads as a product failure.

## The checks

A plan that fails any of these is refused before it queues:

| Rule | Why |
|---|---|
| `case-clash` | PowerShell variable names ignore case: `$b` and `$B` are one variable. Checked across the suite script and the shared scripts it runs with |
| `exit` | `win-ps --interactive` wraps the script in a block: an `exit` ends the wrapper before it writes its result, and the caller waits until its timeout (exit 124) |
| `ocr-raw` | Windows OCR puts spaces between Chinese characters ("多 边 形"): matching OCR text without removing spaces never finds Chinese text |
| `raw-start` | a suite script starts children through `Start-DeskProcess`, so teardown can stop them |
| plan errors | every step has its columns, `max_s` ≥ `est_s`, no `{VAR}` left unfilled, no step longer than a batch |
| fixtures | each saved OCR output still contains its text |
| session 0 | scripts parse on the test PC, stills read back, children stop with their grandchildren |

`test/desk-checks.test.js` keeps two counter-examples from 2026-12-24: a visibility preflight that named the
screen bounds `$b` beside a checkout path `$B`, matched OCR text with `includes("多边形")`, and ended in `exit`. The
checks stop both; the fixed forms pass.

## Comparing runs

```sh
node test/desk/compare.js board <run>/out <baseline out>        # score.txt and figures.jsonl in each
node test/desk/compare.js voice <run>/out <baseline result.json>
```

Takes are compared on their verdicts only, never on timings or credits. A voice baseline with several runs of a
take is compared with its majority; when it split (at most 3 of 5 one way), either result agrees.

## Writing a new test

1. Copy the closest suite in `test/desk/suites/`, keep its shape, and write only the test's own steps.
2. Start every child with `Start-DeskProcess`; return `@{result; note; evidence}` from each step.
3. Run `node test/desk/run.js <plan> --check` until it reports no problems, then run it.

## Steps for scripts that do not use the runner

One-off desktop scripts (checks, recordings, before/after takes on a shared test desktop) do not need the full runner
to report their steps and results. Without step reports, the queue board shows progress as unknown and records no
verdict. A shell script needs two lines:

```sh
. "${OSD_REPO:-$HOME/OpenSkydive}/test/desk/steps.sh"
desk_plan my-suite "open settings" "type the note" "check the reply"
desk_step 1   # … then desk_step 2, desk_step 3 as each step starts
desk_result fail "no reply after 60 s"   # optional, for the open step
desk_done
```

A step with no `desk_result` ends as `done` (跑完待判); a 0 exit is never a pass. hostq missing, an old hostq or the
queue database down: the calls do nothing else and return 0 (hostq keeps the report and sends it later). Node.js
scripts can import `reporter` from `test/desk/report.js` for the same protocol.

A script that cannot be edited can be run as `hostq test wrap --suite <name> -- <command>` instead: its output and
exit code pass through, and the step markers it prints itself (`第 n/N`, `[n/N]` at the start of a line,
`step n of N`) become its steps, marked 自动识别 on the board. A script that prints none registers nothing, and the board
keeps saying 进度未知. `win-lock run` and `hostq run` on a desktop lane remind once per session when a run registered
no steps; they never refuse it. The contract: `crates/hostq/TEST-STEPS.md` in the automation repository.
