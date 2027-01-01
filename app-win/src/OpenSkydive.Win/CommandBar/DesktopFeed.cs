using Microsoft.Graphics.Canvas;
using Microsoft.Graphics.Canvas.UI.Composition;
using Microsoft.UI.Composition;
using Microsoft.UI.Dispatching;
using System.Runtime.InteropServices;
using Windows.Foundation;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The live desktop behind the command bar's windows: each subscribed window gets a drawing surface and a
/// <see cref="MagnifierSource"/> that fills it with what is behind the window while the window is visible. The
/// windows themselves stay visible to screenshots and recordings.
/// </summary>
static class DesktopFeed
{
    [DllImport("user32.dll")] static extern bool IsWindowVisible(nint hwnd);

    public sealed class Target(nint hwnd, CompositionDrawingSurface surface)
    {
        public readonly nint Hwnd = hwnd;
        public readonly CompositionDrawingSurface Surface = surface;
        /// <summary>Frames drawn since the window was last shown; 0 means the surface holds nothing current yet.</summary>
        public volatile int Frames;
        /// <summary>Paused while the window is being dragged on the blur backdrop: Reconcile must not restart capture.</summary>
        public volatile bool Paused;
        /// <summary>
        /// The bar is flying to or from its tray icon on the live blur: no capture, but the session stays parked, so the
        /// end of the flight (and the next show) resumes it instead of starting a new one.
        /// </summary>
        public volatile bool Flying;
        /// <summary>
        /// A flight has ended and the live blur covers the bar until the first frame: as after a drag, that frame is checked
        /// against the last place, not against the screen (which shows the bar), and its delay does not count as a slow show.
        /// </summary>
        public volatile bool Landed;
        public MagnifierSource? Source;
        /// <summary>Raised on the window's dispatcher when the first frame of a show is on the surface.</summary>
        public Action? FirstFrame;
        /// <summary>Raised on the window's dispatcher when the feed stops for a hidden window.</summary>
        public Action? Stopped;
    }

    static readonly object gate = new();
    static Target[] targets = [];
    static CanvasDevice? device;
    static DispatcherQueue? reconcileQueue;
    static DispatcherQueueTimer? timer;
    static int reconcilePending;

    /// <summary>A surface the desktop under <paramref name="hwnd"/> is drawn into while the window is visible.</summary>
    public static Target Subscribe(nint hwnd, Compositor compositor, DispatcherQueue queue)
    {
        device ??= CanvasDevice.GetSharedDevice();
        reconcileQueue ??= queue;
        var graphics = CanvasComposition.CreateCompositionGraphicsDevice(compositor, device);
        var surface = graphics.CreateDrawingSurface(new Size(1, 1),
            Microsoft.Graphics.DirectX.DirectXPixelFormat.B8G8R8A8UIntNormalized, Microsoft.Graphics.DirectX.DirectXAlphaMode.Premultiplied);
        var target = new Target(hwnd, surface);
        target.Source = MagnifierSource.Create(target, device, queue, reason => LiquidGlass.Disable(reason));
        lock (gate) targets = [.. targets, target];
        if (timer is null)
        {
            timer = queue.CreateTimer();
            timer.Interval = TimeSpan.FromMilliseconds(250);
            timer.Tick += (_, _) => { using (PressTiming.Span("ui: feed reconcile")) Reconcile(); };
        }
        RequestReconcile();
        return target;
    }

    public static void Unsubscribe(Target target)
    {
        lock (gate)
        {
            targets = targets.Where(t => t != target).ToArray();
            target.Source?.Dispose();
            target.Source = null;
            if (targets.Length == 0)
            {
                timer?.Stop();
                timer = null;
                reconcileQueue = null;
                Volatile.Write(ref reconcilePending, 0);
            }
        }
    }

    /// <summary>Moves the magnifier with its window now, in the same frame as the move, instead of on its next tick.</summary>
    public static void Follow(Target target, bool force = false) => target.Source?.FollowNow(force);

    /// <summary>
    /// Runs <see cref="Reconcile"/> on the next dispatcher turn instead of synchronously inside a XAML
    /// <c>LayoutUpdated</c> or <c>CompositionTarget.Rendering</c> tick. Starting capture invokes
    /// <c>IGraphicsCaptureItemInterop.CreateForWindow</c> (an out-of-process COM call on the STA thread),
    /// which pumps messages via <c>CoWaitForMultipleHandles</c>; when a 60 Hz animation such as the listening
    /// glow or level meter is active, that pump re-enters XAML's render tick and fails fast with
    /// <c>0x8000FFFF</c> (<c>E_UNEXPECTED</c>).
    /// </summary>
    public static void RequestReconcile()
    {
        var queue = reconcileQueue;
        if (queue is null || Interlocked.Exchange(ref reconcilePending, 1) != 0) return;
        if (!queue.TryEnqueue(() =>
        {
            Volatile.Write(ref reconcilePending, 0);
            Reconcile();
        }))
            Volatile.Write(ref reconcilePending, 0);
    }

    /// <summary>Runs the magnifier of each visible window and stops the others (within 250 ms of a hide).</summary>
    public static void Reconcile()
    {
        Target[] snapshot;
        lock (gate) snapshot = targets;
        var watching = false;
        foreach (var t in snapshot)
        {
            try
            {
                var shown = IsWindowVisible(t.Hwnd);
                t.Source?.SetActive(shown && !t.Paused && !t.Flying, afterMove: t.Landed, park: !t.Paused);
                watching |= shown;
            }
            catch (Exception e)
            {
                t.Source?.Dispose();
                t.Source = null;
                LiquidGlass.Disable($"backdrop capture refused: {e.Message}");
            }
        }
        // Polls only while one of the windows is shown; a show asks for a reconcile itself (LiquidLayer.OnShown).
        if (!watching) timer?.Stop();
        else if (timer is { IsRunning: false }) timer.Start();
    }
}
