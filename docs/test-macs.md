# Running live Mac tests on a test Mac

A live test opens windows, moves the pointer or plays sound. On the Mac someone works at it gets in the way, so that
Mac can send its live tests to others. Without the file below nothing changes: tests run on the Mac they start on.

## Turn it on

Write `~/.local/state/openskydive/queue-route.json` on the Mac you work at, not on the test Macs:

```json
{
  "pool": ["my-pool", "run"],
  "gui": ["~/bin/in-terminal.sh"]
}
```

- `pool`: a command that waits until a test Mac is free, then runs what follows its own `--` with `TEST_HOST` set to that
  Mac's ssh host, and returns its exit code. It is called as `<pool> [--need <tag>]... --label <text> -- <command>`.
- `gui` (optional): a wrapper on the test Mac, called as `<gui> <log> <script>`, that runs the script inside a terminal app
  holding Screen Recording and Accessibility. A process started over ssh holds neither, so `screencapture` needs it.

A test Mac needs `node`, `tar` and ssh with a key. A file that cannot be read as a route stops the run.

## What a run does

1. `openskydive queue -- <command>`, and every script that queues itself, waits in the pool. Nothing runs on this Mac.
2. It copies the git checkout around the current folder (tracked and untracked files without the ignored ones, and
   `node_modules`), or the current folder outside a checkout, into a folder of its own on the test Mac. Paths of this Mac
   in the command and in `OPENSKYDIVE_*` and `OSD_*` variables are rewritten; paths written inside your files are not.
3. The command runs there under that Mac's own live queue and presence gate; its output shows here.
4. Files it wrote come back to the same place here, and the folder is removed. Cancelling stops it there too.

The exit code is the command's. 75 means the test Mac failed or the pool gave up, not the test.

## Options

| Option | Use |
|---|---|
| `--app <bundle id>` | approve and start an app for the run, as on this Mac |
| `--need <tag>` | passed to the pool: what the test Mac must have |
| `--send <path>` | a file or folder outside the checkout, or ignored by git, that the command reads; or one that does not exist yet and the command writes. `app/build/OpenSkydive.app` for `app/whats-new-shots.js` |
| `--env <NAME>` | pass on a variable other than `OPENSKYDIVE_*` and `OSD_*` |
| `--serve` | start a service of the checkout beside the command, on a free port, in `OPENSKYDIVE_TEST_URL`; it has no account. `test/e2e-http.js` and the other scripts that default to port 18790 ask for it themselves |
| `--local "<why>"` | run on this Mac; the reason goes to `queue-local.jsonl` beside the route. `OPENSKYDIVE_QUEUE_LOCAL="<why>"` does the same for a script started directly |

Scripts that open windows but do not queue themselves refuse to start outside the queue on such a Mac
(`src/test-mac-only.js`).

## Turn it off

Delete `queue-route.json`. Live tests run on this Mac again at once.
