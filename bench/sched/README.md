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

A take needs its own service with `agent.concurrent` on. `../steer-done/sides.js` starts one per take for each
checkout and alternates them:

```sh
SD_BENCH=sched SD_CONCURRENT=1 node bench/steer-done/sides.js <out dir> <key file> 3 before=<main checkout> after=<branch checkout>
```

Run it in the test machine's GUI session, as the steer bench's README says (over ssh macOS has no Screen Recording;
on Windows use an interactive scheduled task), and through the machine's test queue.

## Fields

`runs`: one entry per run of the take, with the task it was matched to (by the document its instruction names),
its own verdict `ok`, the readback `truth`, `false_fail`, `false_done`, `mixed` (its answer names another task's
document), `first_act` and `end` (ms from the start). `in_order` (same app): every later task acted only after the
first ended. `stopped_all` (stop-all): every run stopped. `two-apps-seq` runs the two tasks of `two-apps` one after
the other, for the time to compare.
