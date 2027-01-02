# Contributing to OpenSkydive

Thanks for helping. Outside contributions are welcome: bug reports, benchmark results, docs, tests and code.

## Before you start

1. Open an issue first, or comment on an existing one, and describe what you want to change. For anything beyond a
   typo, wait for a maintainer to agree on the approach before you open a pull request. That saves you rework.
2. Keep one pull request to one change. Small pull requests are reviewed faster.
3. Report security problems privately through the repository's **Security → Report a vulnerability** form, never in a
   public issue or pull request.

## Repository layout

| Path | What | Language |
|---|---|---|
| `src/`, `bin/`, `test/` | core service: engine, executors, vision providers, MCP over stdio and HTTP | plain JavaScript (ESM, Node >= 20), no build step |
| `src/agent/` | built-in agent loop | plain JavaScript |
| `native/` | macOS helper | Swift |
| `native-win/` | Windows helper | Rust |
| `app/` | macOS app | Swift |
| `bench/` | benchmarks | plain JavaScript |

## Code rules

- Match the language of the directory you change (table above). Do not add TypeScript, Python or a build step.
- Do not add a dependency without agreeing on it in the issue first.
- Aim for files of 200 lines or fewer; 300 is the hard limit.
- Docs, code comments and commit messages are in English.
- App UI text is written in English in the Swift source; add every new string to both
  `app/Resources/zh-Hans.lproj` and `app/Resources/zh-Hant.lproj`.
- Every executor request must end with the executor's `reset()`.
- Original work only: never copy another product's assets, icons, copy or visuals.

## Tests

- `npm test` runs the unit tests. They use fakes, temp dirs and port 0, so they are safe to run any time.
- Live tests (`test/e2e-*.js`, `bench/*`) drive real apps and the pointer. They wait their turn in a host-wide queue:
  reuse `test/live-setup.js` the way `test/e2e-http.js` does, so a script approves and starts its apps in the
  background and revokes those approvals on exit. Run a command that does not queue itself with
  `openskydive queue -- <command>`. To have them run on another Mac than the one you work at, see `docs/test-macs.md`.
- Use invented text only. Never put screenshots, logs or files with personal data in an issue or pull request.
- Say in the pull request which tests you ran and on which OS version.

## Commits and pull requests

- Write the commit body with four short sections: `Changes:`, `Validation:`, `Impact:` and `Traceability:` (the issue
  number).
- A change users will notice gets one `What's new:` line per feature in the body, a sentence written for users
  (`What's new: Hold Fn to talk to the command bar.`). The release notes open with these lines under "What's New".
- Sign off every commit (`git commit -s`). The sign-off states that you wrote the change or otherwise have the right to
  submit it under the project's license, as described by the
  [Developer Certificate of Origin](https://developercertificate.org/).
- By contributing you agree that your contribution is licensed under the [MIT License](LICENSE).
- Continuous integration from a first-time contributor's fork runs after a maintainer approves it.

## Contributors wall

A merged pull request, or a reported problem that we confirm and fix, puts your GitHub avatar on the README's
contributors wall. The list lives in `docs/contributors/contributors.json` (run `node scripts/contributors.js --fetch`
after changing it). If you would rather not appear there, tell us in an issue and we will remove you.

## Review

Every pull request is reviewed before it is merged. A small change to Markdown under `docs/` from a contributor who
already has a merged pull request, signed off and free of conflicts, may be merged after an automated review. A
maintainer reviews everything else line by line and runs its tests before merging. We may ask for changes, split
a pull request, or decline one that does not fit the project; we will say why.

### When a maintainer finishes your pull request

If a pull request fits the project but still needs work (a rebase, tests, a fix, or a run on macOS and Windows), a
maintainer may take it over and finish it in a new pull request instead of sending it back to you. Your commits keep
you as their author; if they have to be rewritten or squashed, the result carries a `Co-authored-by:` line with the
name and email from your commits. We never sign off on your behalf: if your commits lack `Signed-off-by:`, we will
ask you to add it, or to confirm in the pull request that your change may be contributed under the project license
and the DCO. We reply in your pull request when we take it over, when it is merged and when it ships in a release.
If you would rather finish it yourself, say so in the pull request.
