# OpenSkydive for Windows

Native WinUI 3 desktop app for OpenSkydive on Windows 10 (19041+) and Windows 11.

## Layout

| Path | Role |
|---|---|
| `OpenSkydive.Win.sln` | Visual Studio / dotnet solution |
| `build.ps1` | Restore, build, and publish self-contained output to `build/` |
| `src/OpenSkydive.Win/Design/` | Liquid glass primitives, tokens, motion, and generic controls |
| `src/OpenSkydive.Win/CommandBar/` | Command bar window, voice/text input, and agent loop UI |
| `src/OpenSkydive.Win/Companion/` | Click-through cursor companion overlay |
| `src/OpenSkydive.Win/Shell/` | Tray icon, single-instance bridge, `openskydive://` protocol, service supervisor, What's New, Contact Support |
| `src/OpenSkydive.Win/Settings/` | Sidebar settings window and config/requirements panes |
| `src/OpenSkydive.Win/Onboarding/` | First-run pages; `OnboardingFit.cs` fits them to small windows and large text |
| `src/OpenSkydive.Win/Strings/` | `.resw` localization tables (`en-US`, `zh-Hans`, `zh-Hant`) |
| `tests/OnboardingFitTests/` | Lays out the first-run pages and the notice window at every display scale and fails when something is cut |
| `tests/DoubaoHandshakeTests/` | A fake server on 127.0.0.1 refuses the Doubao handshake with 401, 403 and 500; checks the localized command-bar message in each language (`dotnet run --project tests/DoubaoHandshakeTests`) |
| `tests/SignInGateTests/` | A sign-in reads the service status first: signed in, it adopts the status and opens no browser; signed out or no answer, the browser sign-in goes ahead (`dotnet run --project tests/SignInGateTests`) |
| `tests/ConnectedAgentsTests/` | Settings > Connected agents counts runs the user stopped apart from runs that ended in an error (`dotnet run --project tests/ConnectedAgentsTests`) |
| `tests/ServiceLocateTests/` | The app starts its own service at once when nobody listens on the port, and waits for one that holds it (`dotnet run --project tests/ServiceLocateTests`) |
| `tests/SlowShowTests/` | Bar windows that come up together count as one slow show; two slow shows in a row still turn liquid glass off (`dotnet run --project tests/SlowShowTests`) |
| `tests/MicSessionTests/` | The microphone opens and closes off the UI thread, one device at a time; a take that ended stays mute and never falls back (`dotnet run --project tests/MicSessionTests`) |
| `tests/CredentialWriteTests/` | A refused Credential Manager write reports false and logs the error code without the key; the Doubao card's Save stays off on an empty key field (`dotnet run --project tests/CredentialWriteTests`) |

## Build

Requires Windows 10 19041+ and .NET 10 SDK (no Visual Studio required):

```powershell
.\build.ps1
# Self-contained output lands in .\build\OpenSkydive.exe
```

Options:

- `-Configuration Debug|Release` (default: `Release`)
- `-Platform x64|ARM64` (default: `x64`)
- `-NoPublish` (build only, skip self-contained publish)
- `-Clean` (remove `build/`, `bin/`, and `obj/` first)

## Command bar glass

The command bar, its pills and its cards are refractive liquid glass (`CommandBar/LiquidGlass.cs`, look in
`LiquidGlassLook.cs`, edge in `Design/Glass/GlassBrushes.cs` `DarkRimStops`): WinUI.LiquidGlass over a live copy of the desktop. Cards of
body text (output, Agent and voice menus) take a denser tint so white text stays at 4.5:1 or better over a white
window. `CommandBar/GlassPolicy.cs` steps down to the blur backdrop when transparency effects are off, a high-contrast
theme or energy saver is on, the session is Remote Desktop, or the display runs on a software adapter; with
transparency off or high contrast the glass is a solid fill.

| Variable | Effect |
|---|---|
| `OPENSKYDIVE_LIQUID_GLASS=0` | Blur backdrop only |
| `OPENSKYDIVE_LIQUID_GLASS=1` | Liquid glass even where the policy would step down (tests) |
| `OPENSKYDIVE_GLASS_TUNE="Name=value;…"` | Overrides LiquidGlassBrush properties by name; `Bar.` or `Reading.` limits one to the bar or the cards |
| `OPENSKYDIVE_GLASS_TRACE=1` | Appends glass decisions to `liquid-glass.log` in the log dir |
| `OPENSKYDIVE_GLASS_HEARTBEAT=0` | Turns off the check that a shown desktop copy still follows the desktop (`CommandBar/FeedHeartbeat.cs`; a copy that stops is started again once, then the bar steps down to the blur backdrop) |
| `OPENSKYDIVE_GLASS_FEED_FREEZE=hide\|drop` | Test hook: freezes a working desktop copy `OPENSKYDIVE_GLASS_FEED_FREEZE_MS` (default 3000) after its first frame; `hide` stops the magnifier drawing, `drop` stops frames reaching the glass |
