# Releasing OpenSkydive

Releases are batched and published only after a maintainer confirms them. Each release is a `vX.Y.Z` tag on
`main`, a version commit (`release: vX.Y.Z`) and a GitHub release carrying `OpenSkydive-X.Y.Z.dmg` (also as
`OpenSkydive.dmg`) and `OpenSkydive-X.Y.Z.zip`, the macOS app signed with a Developer ID and notarized, and
`OpenSkydive-Setup-X.Y.Z.exe` (also as `OpenSkydive-Setup.exe`), the Windows installer (see "Windows").

## Steps

```sh
node bin/release.js status            # shipped commits since the last v* tag, next version, ready candidate
node bin/release.js prepare           # candidate of origin/main: fresh clone, version commit, npm ci, npm test,
                                      # app/build.sh --notarize; nothing is pushed
node bin/release.js publish --version X.Y.Z --yes   # after confirmation: push the version commit, wait for its
                                      # Windows tests (up to 40 minutes), then tag and release
node bin/release.js discard           # drop a ready candidate
```

- Only commits that touch `app/`, `app-win/`, `src/`, `bin/`, `native/`, `native-win/`, `skills/` or the package files count as shipped;
  documentation and site changes alone never make a release due.
- The next version bumps the patch of the last tag (the first release uses the version in `package.json`).
- `prepare` writes draft notes (`notes.md` next to the zip): "What's New" from the commits' `What's new:` lines
  (CONTRIBUTING.md), then issue-linked fixes (`Fixes #n` in a commit), then the other changes, and the install lines.
  Rewrite them for users before publishing, keeping this order: `## What's New` (new features, each a bold name and
  one sentence on what users can now do), `## Fixed`, `## Improvements`, `## Install`.
- After the GitHub release, `publish` adds the published notes, without the title and install lines, to the top of
  `CHANGELOG.md` (Keep a Changelog layout, newest first) in a commit `docs: changelog for vX.Y.Z` on main. Documentation
  alone never makes a release due, so that commit starts none. A failed changelog step is reported in the result
  (`changelog: failed: …`), not thrown: the release is already out.
- `prepare` needs notarization credentials: `NOTARY_PROFILE` (a `notarytool` keychain profile), or
  `NOTARY_KEY_PATH`, `NOTARY_KEY_ID` and `NOTARY_ISSUER_ID` (an App Store Connect API key).
- After the zip, `prepare` runs `app/dmg.sh --out <dir>/OpenSkydive-X.Y.Z.dmg`: the app beside an Applications link in a
  compressed image whose window is laid out by `appdmg` (pinned in `dmg.sh`, fetched with `npx`): fixed size, hidden
  toolbar, 128 pt icons at fixed spots over `design/dmg/background.png` (Retina `@2x` beside it), an arrow from the app
  to the folder (layout `design/src/dmg-layout.js`, art `node design/src/dmg-background.js`), signed with the app's
  Developer ID, notarized and stapled (`spctl` must accept it). The candidate records it as `dmg` and `dmg_sha256`;
  `publish` refuses a missing or changed image.
- After `publish`, `src/release/prune.js` removes what each published version can rebuild from its tag
  (`node_modules`, build intermediates, the second copy of the app); installers, notes and dSYMs stay.
- `publish` uploads `OpenSkydive-X.Y.Z.dmg`, the same image again as `OpenSkydive.dmg`, and the zip to GitHub
  Releases, then uploads the versioned files (`OpenSkydive-X.Y.Z.dmg`, `OpenSkydive-X.Y.Z.zip`,
  `OpenSkydive-Setup-X.Y.Z.exe`) and `latest.json` to the configured object-storage bucket (`src/release/oss.js`).
  - Website download buttons link to `https://openskydive.bot/download/OpenSkydive.dmg` and
    `https://openskydive.bot/download/OpenSkydive-Setup.exe` (versioned paths `OpenSkydive-X.Y.Z.dmg` and
    `OpenSkydive-Setup-X.Y.Z.exe` work too), with GitHub Releases kept as a fallback link.
  - The `openskydive.bot` edge resolves unversioned aliases via `latest.json` (cached 60 s) and issues a 302
    redirect: mainland China visitors receive the versioned file from the CDN origin, and other visitors receive the
    GitHub Releases asset (Fastly global CDN). Checksums are byte-for-byte identical.
  - OSS upload reads `OPENSKYDIVE_OSS_BUCKET`, `OPENSKYDIVE_OSS_ENDPOINT`, `OPENSKYDIVE_OSS_PREFIX`,
    `OPENSKYDIVE_OSS_ACCESS_KEY_ID` and `OPENSKYDIVE_OSS_ACCESS_KEY_SECRET` (or a local `~/.config/openskydive/release.json`
    outside the repository). When unconfigured, `publish` skips the OSS step cleanly; `node bin/release.js sync-cdn --version X.Y.Z`
    re-uploads an already-published GitHub release after verifying SHA-256 digests.
- `publish` refuses when `origin/main` moved after `prepare` (prepare again) or when the zip changed. The candidate's
  own version commit on main, pushed by an earlier `publish` that stopped at the Windows tests, does not count as moved.
- The candidate and its clone live in `~/.local/state/openskydive/release` (`OPENSKYDIVE_RELEASE_DIR` overrides).

## Hard release hold

`~/.local/state/openskydive/release-hold.json` (`reason`, `by`, `at`, optional `until_note`) is the shared hard hold
switch read by both `cpu-watchdog` and `bin/release.js`. File existence alone activates the hold; corrupt or unreadable
files also fail closed as held.

- `node bin/release.js publish` checks the hold file at startup (before pushing the version commit) and again after the
  Windows test wait (before tagging, creating the GitHub release, or uploading to OSS). There is no bypass flag.
- `node bin/release.js prepare` and `node bin/release.js status` are unaffected; `status` includes a `hold` field
  describing the active hold (or `null`).
- Enable or lift the hold via `cpu-watchdog osd-release --hold '<reason>'` and `cpu-watchdog osd-release --resume`.

## Windows tests

`prepare` runs `npm test` on the Mac only. The Windows tests run on Cloud Build ([ci.md](ci.md)), so `publish` first
pushes the version commit to `main`, which starts `osd-windows`, and then waits for that run
(`src/release/windows-ci.js`). It tags and uploads only when a run of exactly that commit is `SUCCESS` and its step
output says `{"tests":"full","exit":0}`. It stops, names the reason and the run's link, and leaves no tag, GitHub
release or upload behind when:

- the run failed, was cancelled or timed out;
- the run skipped the tests, or does not say that it ran them;
- no such run finished within 40 minutes;
- the results could not be read five times in a row (`gcloud auth print-access-token` must work on the release host).

No flag skips this. Run `publish` where a wait of up to 40 minutes survives (in the background, not under a short
command timeout). After a stop, the version commit is already on `main`:

- The tests found a problem: fix it on `main`, then `prepare` again. The version stays the same, and the candidate is
  the new head without another version commit.
- The run itself broke, or the head's only run skipped the tests: `ci/gcp/run.sh windows <commit>`, then the same
  `publish` command again. A passing rerun of the same commit counts.

## Update check in the app

The app reads `https://api.github.com/repos/Mars-CRM-Agent/OpenSkydive/releases/latest` 10 s after launch,
every 24 h and from **Check for Updates…** (app menu and menu bar menu). The feed stays on the GitHub API: it
provides canonical asset SHA-256 digests alongside release notes and draft/prerelease filtering. The archive itself
(Mac `OpenSkydive-X.Y.Z.zip`, Windows `OpenSkydive-Setup-X.Y.Z.exe`) is fetched through
`https://openskydive.bot/download/<versioned name>` first, so mainland China gets the CDN mirror like the website
buttons, with the GitHub asset URL as the fallback; the bytes are checked against the feed digest either way
(`downloadURLs` in `UpdateInstaller.swift`, `DownloadUrls` in `UpdateInstaller.cs`; issue #213). For a scripted check,
`OPENSKYDIVE_UPDATE_FEED=file:///path/release.json` replaces the feed and `--update-result <path>` writes one
check's outcome as JSON.

## Windows

Decided by the founder (2026-12-17). A Windows release is a per-user installer, `OpenSkydive-Setup-X.Y.Z.exe` (also
as `OpenSkydive-Setup.exe`, the fixed name the home page links for Windows visitors), that installs to
`%LOCALAPPDATA%\Programs\OpenSkydive` without administrator rights. Every exe and dll of ours and the installer are signed
with Azure Artifact Signing (Trusted Signing) once the company's account exists (see "Windows signing").

### Installer: Inno Setup

The installer is [Inno Setup](https://jrsoftware.org/isinfo.php) (`app-win/installer/OpenSkydive.iss`), not Velopack:

- The install path is fixed by the founder's decision and by the code that finds the parts: the service looks for
  the helper at `%LOCALAPPDATA%\Programs\OpenSkydive\openskydive-native.exe` (`src/platform/win32.js`), and the app
  looks for `runtime\node.exe` and `service\bin\openskydive.js` beside its own exe (`ServiceSupervisor.cs`).
  Velopack installs to `%LOCALAPPDATA%\<id>\current` with its own `Update.exe` beside it; Inno installs to any path.
- Start menu entry, `openskydive://`, the start-at-login value and a clean uninstall are declared in one script,
  with the same registry keys and quoting as `ProtocolRegistrar.cs` and `StartupRegistrar.cs`.
- Inno signs the installer and its uninstaller through the same `sign.ps1` as the executables.
- Self-update stays simple: running a newer Setup over an install upgrades it in place (same `AppId`); it stops the
  app, its service and the helper first (only processes whose executable lives under the install directory),
  replaces `service\` and `runtime\` whole, and with `/VERYSILENT /RELAUNCH` reopens the app (with
  `--after-update`). Velopack's delta updates are not needed for a 60 MB app that ships every few weeks.
- While that Setup runs (up to a minute), `%LOCALAPPDATA%\OpenSkydive\updates\installing.json` names it, and any
  other launch of the app exits at once, so it cannot offer the same update again; Setup logs to
  `updates\setup.log`. "Update & Restart" reads the feed again first when the last check is over 15 minutes old,
  and installs a newer release in place of the staged one (`UpdateCheck.Install.cs`, `UpdateInProgress.cs`).

Layout under `%LOCALAPPDATA%\Programs\OpenSkydive`:

| Path | From |
|---|---|
| `OpenSkydive.exe` and the .NET / Windows App SDK files | `app-win/build.ps1 -Version X.Y.Z` (self-contained) |
| `openskydive-native.exe` | `native-win`, `cargo build --release --locked` |
| `runtime\node.exe` | Node, pinned by version and SHA256 in `app-win/package.ps1` |
| `service\` (`bin`, `src`, `skills`, `package.json`, production `node_modules`) | this repository, `npm ci --omit=dev` |

Uninstall removes the program, the Start menu entry, `HKCU\Software\Classes\openskydive` and the `Run` value
`OpenSkydive`. Settings and state in `%APPDATA%\OpenSkydive` and `%LOCALAPPDATA%\OpenSkydive` stay, as they do when
the macOS app is dragged to the Trash. With no settings file yet, the app takes "Start at Login" from the
installer's choice (`AppPrefs.cs`).

### Building

`app-win/package.ps1 -Version X.Y.Z [-OutDir <dir>] [-RequireSigning]` builds everything on a Windows host with the
.NET 10 SDK, Rust, Node and npm, and Inno Setup 7 (`innosetup-7.x.exe /CURRENTUSER`, or `OPENSKYDIVE_ISCC`). It
writes `OpenSkydive-Setup-X.Y.Z.exe`, `OpenSkydive-Setup.exe` and `windows.json` (version, sha256, Node version,
the signature status of each staged exe and dll).

`node bin/release.js prepare` builds the Windows installer of the same version commit after the macOS assets:
it archives the commit, copies it to `OPENSKYDIVE_WIN_HOST` (an SSH alias) under `OPENSKYDIVE_WIN_DIR` (default
`D:\openskydive-release` when `D:\` exists on the build host, else `%USERPROFILE%\openskydive-release`), runs
`package.ps1` there as a one-shot scheduled task in the signed-in user's
session (so a dropped SSH connection does not kill the build), and copies the installer back. The candidate records
it as `windows` (`setup`, `setup_sha256`, `signed`). `prepare --no-windows` skips the step.
`node bin/release.js windows --version X.Y.Z [--ref <rev>]` builds a trial installer of any commit the same way and
touches no candidate.

`publish` uploads `OpenSkydive-Setup-X.Y.Z.exe` and the same file as `OpenSkydive-Setup.exe` with the macOS assets.
It refuses a changed installer, and an unsigned one unless the command says `--unsigned-windows`, which needs the
founder's explicit agreement for that release.

### Windows signing

`app-win/sign.ps1` signs with SignTool and the Artifact Signing dlib once these are set on the build host (user
environment variables, so the scheduled task sees them):

- `OPENSKYDIVE_SIGN_METADATA`: `metadata.json` with `Endpoint` (the account's region, e.g.
  `https://eus.codesigning.azure.net`), `CodeSigningAccountName` and `CertificateProfileName`.
- `OPENSKYDIVE_SIGN_DLIB`: `Azure.CodeSigning.Dlib.dll` (x64) from
  `winget install -e --id Microsoft.Azure.ArtifactSigningClientTools`, which installs it per user under
  `%LOCALAPPDATA%\Microsoft\MicrosoftArtifactSigningClientTools\`.
- `OPENSKYDIVE_SIGNTOOL` (optional): `signtool.exe`; by default the newest Windows SDK x64 SignTool (not 10.0.20348).
- An Azure identity with the role **Artifact Signing Certificate Profile Signer** on the account or profile. The
  release build runs as a scheduled task, where an interactive `az login` expires, so use an app registration (service
  principal) holding only that role, with `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` and `AZURE_CLIENT_SECRET` as user
  environment variables. Its secret expires (two years at most): create a new one before then. In `metadata.json`
  add `ExcludeCredentials` listing every credential type except `EnvironmentCredential`, so the dlib does not wait on
  a managed-identity probe first.

Set `OPENSKYDIVE_SIGN_METADATA` and `OPENSKYDIVE_SIGN_DLIB` only once the certificate profile exists: `sign.ps1
-Check` treats the two as "configured", and a build would then fail at the first signature.

Without them `package.ps1` builds an unsigned installer and says so (`signed: false`); `-RequireSigning` makes that an
error. With them, `signed: true` means the installer and every staged exe and dll are `Valid`; files that already carry
another publisher's signature (node.exe, the .NET and Windows App SDK runtime) keep it, and any file left unsigned
fails the build instead of shipping as signed. Timestamps come from `http://timestamp.acs.microsoft.com`, so signatures outlive the 3-day certificates.

#### Account and identity validation

Checked 2026-12-18 against Microsoft's quickstart (updated 2026-11-20) and FAQ:

- Public Trust organization validation is open to organizations in the US, Canada, the EU, the UK, Australia, New
  Zealand, Japan, South Korea, Singapore, Switzerland, Norway and Israel; individual developers only in the US and
  Canada. The docs state no minimum company age.
- Free, trial and sponsored subscriptions are refused: the account needs a Pay-As-You-Go subscription. Basic is
  US$9.99 a month for 5,000 signatures (Azure Retail Prices API, meter "Basic Account").
- Validation takes 1 to 30 business days. The primary email must belong to a person, on a domain the company owns;
  the secondary email (a list is fine) must be on the same domain. The portal accepts a US tax ID as digits only.
- The validated legal name becomes the certificate subject (`CN=` and `O=`), and Windows shows it as the publisher in
  the UAC and SmartScreen dialogs; a trading name cannot replace it.
- A certificate profile can be created only after the validation completes. SmartScreen reputation still builds with
  download history: a signed installer names its publisher at once, but a new certificate may still see the
  "Windows protected your PC" prompt for a while.

## Update check in the Windows app

The same check as the macOS app (`app-win/src/OpenSkydive.Win/Shell/UpdateCheck.cs`): `releases/latest` 10 s after
launch, every 24 h and from **Check for Updates…** in the tray menu (after Contact Support, as on macOS). A newer
tag turns the item into **Update Available (vX.Y.Z)…**, which opens the release page; nothing installs by itself.
`OPENSKYDIVE_UPDATE_FEED` (an `https://` or `file:///` JSON) and `--update-result <path>` work as on macOS. The
current version is the app's product version, which `package.ps1` sets from the release version.
