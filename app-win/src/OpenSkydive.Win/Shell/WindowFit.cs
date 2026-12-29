using System.Runtime.InteropServices;
using Microsoft.UI;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using OpenSkydive.CommandBar;
using Windows.Graphics;
using WinRT.Interop;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Sizes a fixed-size window from its design size in DIPs: the display's scale decides the pixels and the work area
/// caps them. <see cref="Follow"/> keeps that true while the window is open.
/// </summary>
public static class WindowFit
{
    /// <summary>The visible frame in physical pixels: the design size at this scale, 20 px inside the work area.</summary>
    public static SizeInt32 VisibleSize(int designWidth, int designHeight, double scale, RectInt32 work) => new(
        Math.Min((int)Math.Ceiling(designWidth * scale), Math.Max(400, work.Width - 20)),
        Math.Min((int)Math.Ceiling(designHeight * scale), Math.Max(320, work.Height - 20)));

    /// <summary>First placement: the visible frame at its size, centred in the work area.</summary>
    public static void Place(nint hwnd, AppWindow appWindow, int designWidth, int designHeight)
    {
        var work = DisplayArea.GetFromWindowId(appWindow.Id, DisplayAreaFallback.Primary).WorkArea;
        var target = VisibleSize(designWidth, designHeight, Scale(hwnd), work);
        appWindow.Resize(target);
        var (padW, padH) = InvisibleBorder(hwnd);
        var finalW = target.Width + padW;
        var finalH = target.Height + padH;
        appWindow.MoveAndResize(new RectInt32(work.X + (work.Width - finalW) / 2, work.Y + (work.Height - finalH) / 2, finalW, finalH));
    }

    /// <summary>
    /// Sizes the window again when its scale, its display's resolution or the work area changes, and when it is dropped
    /// on another display. Windows only stretches the old frame by the new scale, which can leave it larger than the
    /// screen, or small for good after a visit to a small one.
    /// </summary>
    public static void Follow(Window window, int designWidth, int designHeight) => Follow(window, () => (designWidth, designHeight));

    /// <summary>The same for a window whose design size depends on its content. Call the returned action when it changed.</summary>
    public static Action Follow(Window window, Func<(int Width, int Height)> design)
    {
        var follower = new Follower(window, design);
        window.Closed += (_, _) => follower.Stop();
        return follower.Queue;
    }

    private static double Scale(nint hwnd) => Math.Max(96u, HudWin32.GetDpiForWindow(hwnd)) / 96.0;

    /// <summary>The resize border Windows counts in the window rect but does not draw.</summary>
    private static (int W, int H) InvisibleBorder(nint hwnd)
    {
        if (!GetWindowRect(hwnd, out var win) || DwmGetWindowAttribute(hwnd, 9 /* DWMWA_EXTENDED_FRAME_BOUNDS */, out var seen, Marshal.SizeOf<Frame>()) != 0)
            return (14, 7);
        return (Math.Max(0, win.Right - win.Left - (seen.Right - seen.Left)), Math.Max(0, win.Bottom - win.Top - (seen.Bottom - seen.Top)));
    }

    private sealed class Follower
    {
        private const uint WmSize = 0x0005, WmSettingChange = 0x001A, WmDisplayChange = 0x007E, WmEnterSizeMove = 0x0231, WmExitSizeMove = 0x0232, WmDpiChanged = 0x02E0;
        private const nint SpiSetWorkArea = 0x002F;
        private const nuint SubclassId = 0x0F17;
        private readonly Window _window;
        private readonly nint _hwnd;
        private readonly Func<(int Width, int Height)> _design;
        private readonly HudWin32.SubclassProc _proc;
        /// <summary>The window's middle as a share of the work area, from when the user last placed it.</summary>
        private double _middleX = 0.5, _middleY = 0.5;
        private bool _screenChanged, _dropped, _moving, _queued, _stopped;

        public Follower(Window window, Func<(int Width, int Height)> design)
        {
            _window = window;
            _hwnd = WindowNative.GetWindowHandle(window);
            _design = design;
            _proc = OnMessage;
            HudWin32.SetWindowSubclass(_hwnd, _proc, SubclassId, 0);
        }

        public void Stop()
        {
            _stopped = true;
            HudWin32.RemoveWindowSubclass(_hwnd, _proc, SubclassId);
        }

        private nint OnMessage(nint hwnd, uint msg, nint wParam, nint lParam, nuint id, nuint data)
        {
            var result = HudWin32.DefSubclassProc(hwnd, msg, wParam, lParam);
            switch (msg)
            {
                case WmDpiChanged or WmDisplayChange:
                case WmSettingChange when wParam == SpiSetWorkArea:
                    _screenChanged = true;
                    Queue();
                    break;
                case WmEnterSizeMove:
                    _moving = true;
                    break;
                case WmExitSizeMove:
                    _moving = false;
                    _dropped = true;
                    Queue();
                    break;
                case WmSize when wParam == 0 && _screenChanged: // restored after the screen changed while minimized
                    Queue();
                    break;
            }
            return result;
        }

        public void Queue()
        {
            if (_queued || _moving || _stopped) return;
            _queued = _window.DispatcherQueue.TryEnqueue(() => { _queued = false; Refit(); });
        }

        private void Refit()
        {
            if (_stopped || _moving) return;
            var app = AppWindow.GetFromWindowId(Win32Interop.GetWindowIdFromWindow(_hwnd));
            if (app.Presenter is OverlappedPresenter { State: OverlappedPresenterState.Minimized })
            {
                _screenChanged = true; // sized when it is restored
                return;
            }
            var work = DisplayArea.GetFromWindowId(app.Id, DisplayAreaFallback.Nearest).WorkArea;
            var (width, height) = _design();
            var want = VisibleSize(width, height, Scale(_hwnd), work);
            var (padW, padH) = InvisibleBorder(_hwnd);
            int w = want.Width + padW, h = want.Height + padH;
            if (_dropped)
            {
                _dropped = false;
                _middleX = (app.Position.X + app.Size.Width / 2.0 - work.X) / work.Width;
                _middleY = (app.Position.Y + app.Size.Height / 2.0 - work.Y) / work.Height;
                // A window the user only dragged, even partly off the screen, stays where it was dropped.
                if (!_screenChanged && app.Size.Width == w && app.Size.Height == h) return;
            }
            _screenChanged = false;
            // Not from where the window is now: by this time Windows has already moved it for the new scale.
            var x = work.X + (int)Math.Round(_middleX * work.Width - w / 2.0);
            var y = work.Y + (int)Math.Round(_middleY * work.Height - h / 2.0);
            app.MoveAndResize(new RectInt32(
                Math.Clamp(x, work.X, Math.Max(work.X, work.X + work.Width - w)),
                Math.Clamp(y, work.Y, Math.Max(work.Y, work.Y + work.Height - h)), w, h));
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Frame { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll")] private static extern bool GetWindowRect(nint hwnd, out Frame rect);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(nint hwnd, int attr, out Frame rect, int size);
}
