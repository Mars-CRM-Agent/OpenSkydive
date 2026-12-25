# Onboarding and notice fit check

Lays out every onboarding page and the account notice window at the window sizes that display scales leave for them, and
fails when a text or a control is cut off. It compiles the app's own sources, draws off screen without focus, and starts no service or shortcut.

```powershell
dotnet build -c Release -r win-x64 -p:Platform=x64
.\bin\x64\Release\net10.0-windows10.0.26100.0\win-x64\OpenSkydive.OnboardingFitTests.exe --out D:\src\osd-fit
```

Run it in a signed-in desktop session (WinUI does not start in an SSH session). `result.txt` in the `--out` folder has
one line per layout; the exit code is 0 when nothing is cut at a scale Windows offers, 1 when something is, 2 on a crash.

| Option | Meaning |
|---|---|
| `--lang en-US,zh-Hans,zh-Hant,long` | Languages (default: all). `long` is English made 40 % longer, for languages still to come |
| `--text-scale 150` | Windows "Text size", 100 to 225. Only this process sees it; the user's setting stays |
| `--shots 1920x1080@175,1366x768@125` | Also saves the pages at these screens as PNG |
| `--page 5-voice` | Only the page states whose name contains this; `--page notice` runs only the notice window |

## What it covers

- Screens (`Screens.cs`): 1366x768, 1920x1080, 2560x1440, 2880x1800 and 3840x2160, each at 100 to 300 %, less a 48 DIP
  taskbar. The window size comes from the app's own `WindowFit`, and must stay inside the work area. The page gets that
  size less the window's frame, as on a real screen (998x686 DIP at 100 %).
- `offered` and `beyond`: Windows stops offering a scale when the display would keep less than about 600 DIP of height.
  A custom scale can go past that. Those sizes run and are reported as `beyond`, without failing the check.
- Pages (`PageStates.cs`): each page and the states that change its height, such as a failed sign-in or a long result.
- Notice window (`Notices.cs`): invented messages, short and long, with one button and with two. The window's height
  follows its text, so each screen is laid out at the size the window asks for there. Every button must be in view,
  outside the part that scrolls, and the topmost element where it would be clicked: the window has no other way out.
- A page that scrolls passes: its main button is outside the part that scrolls, and the check requires it in view.

`node test/win-onboarding-fit.test.js` guards the rules in the source on every platform. On Windows it also runs this
check when `OPENSKYDIVE_ONBOARDING_FIT` names the built exe.
