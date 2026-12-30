# Scheduling bench

Measures how the built-in agent handles words that start another task while one runs (`src/agent/sched.js`,
config `agent.concurrent`): whether an unrelated task in another app runs beside the first, whether a task in the
same app waits for the first, whether one task failing leaves the other alone, whether one sentence with three
tasks becomes three runs, and whether "全部停下" stops them all. Each task is scored on its own against a readback
that needs no model, so a run that says "done" while its document lacks the words counts as a false "done".

The text app is the steer bench's (`../steer-done/host.js`: TextEdit on macOS, Word on Windows); the second app is
Script Editor on macOS and Excel on Windows (`apps.js`), both read back through AppleScript or COM. Every word,
document and file is made up.

## Run

A take needs its own service with `agent.concurrent` on, which is the default; `SD_CONCURRENT=0` sets it off for a
comparison, `SD_CONCURRENT=1` sets it on by name. `../steer-done/sides.js` starts one per take for each checkout and
alternates them:

```sh
SD_BENCH=sched node bench/steer-done/sides.js <out dir> <key file> 3 before=<main checkout> after=<branch checkout>
```

Run it in the test machine's GUI session, as the steer bench's README says (over ssh macOS has no Screen Recording;
on Windows use an interactive scheduled task), and through the machine's test queue.

## Fields

`runs`: one entry per run of the take, with the task it was matched to (by the document its instruction names),
its own verdict `ok`, the readback `truth`, `false_fail`, `false_done`, `mixed` (its answer names another task's
document), `first_act` and `end` (ms from the start). `in_order` (same app): every later task acted only after the
first ended. `stopped_all` (stop-all): every run stopped. `two-apps-seq` runs the two tasks of `two-apps` one after
the other, for the time to compare.
`one-doc` and `two-docs` (one instruction, one or two documents of the same app) check that the document behind is
reached; `texts` keeps both documents as the run left them. `SD_VOICE=1` sends the words as spoken in the bar, so the
run works in front.

The readback reads the take's own files, by their full path in the take's folder, never a document that only has
the same name. `strays` counts, per task, the documents of that name open from another folder at the end: a run that
found and opened another copy (a File Explorer search) makes the take no clean measurement. Each take removes its
folder, and every earlier one, so an earlier take's copy cannot be found.
