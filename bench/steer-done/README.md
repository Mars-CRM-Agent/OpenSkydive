# Steer bench: done per instruction

Measures how runs end when the user sends new words while a task runs (src/agent/ledger.js, settle.js). Each
take posts a typed instruction to its own service, sends the scenario's new words at set moments (after the nth
tool call or drawing, or right as the run answers), and reads back what really happened (TextEdit on macOS,
Word on Windows, through host.js). A take is scored:

| field | meaning |
|---|---|
| `ok` | the run's own verdict (`final.ok`) |
| `truth` | the readback: the task as a whole was really done |
| `false_fail` | `truth` but not `ok`: the founder's "it did it but says it did not" |
| `false_done` | `ok` but not `truth`: must stay 0 |
| `error_steered` | the final text is `Error: steered` |
| `paused` | the run stopped at its turn budget (not counted as a false failure: it says it paused) |
| `doc` | the document text read back after the take |

Scenarios (scenarios.js; all words and documents made up):

| id | what |
|---|---|
| `mark-clear` | replay of trace 220212: scroll, circle, mark again; then "滚动幅度再大一些", then "把画面上的标注全部清空" |
| `answer-steer` | replay of trace 215939: new words arrive 200 ms after the run's answer, while it is checked |
| `append` | a follow-up that adds a line after the first tool call |
| `correct` | "不对，…改成…" after the first tool call |
| `fail` | a document that does not exist: must end not done |
| `stop` | stopped after two tool calls |

Run on a test Mac (not a Mac someone works at), inside the host test queue, in that Mac's GUI session: a
process started straight from ssh gets no Screen Recording, so screenshots and marks fail and the takes do not test
what they should. Start `sides.js` in a new terminal window there and wait for it to finish:

```sh
ssh <test mac> 'open -na Ghostty --args -e /bin/zsh -c "cd ~/osd-steer-done && node steer-bench/sides.js out key 3 before=before after=after; touch out/DONE"'
```

The `fail` scenario's document is swept from the editor's usual save folders before and after each take;
`made_missing` records a run that saved it anyway.

On the ROG, `sides.js` runs in the interactive session as a one-shot Interactive scheduled task, inside `win-lock`.
Each side is a checkout (`src`, `bin`, `package.json`, `node_modules`); the planner is `deepseek-aisa` with the key
read from the key file (`SD_PROVIDER=openskydive-cloud` uses the host's signed-in test account). Results:
`<out>/<side>.jsonl`, one line a take, and `<out>/<side>-<scenario>-events.jsonl` with every event of the run.
