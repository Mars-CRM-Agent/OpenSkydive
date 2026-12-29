using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.UI.Dispatching;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Point shots from the command bar (docs/point-shots.md), the Windows twin of PointMarks.swift, only once the
/// user asked to mark ("标注一下", "圈一下这里"; MarkIntent.cs) and until that request is handled or they say
/// "关闭标注". While marking, a pointing word in what is heard so far ("这个", "这里", "this", "here") or a left
/// click anywhere takes a shot where the pointer is at that moment: the service (POST /point) captures the
/// monitor, rings the spot and keeps the files. Clicks are only observed by polling the button state (no
/// hook, nothing consumed), nothing moves and nothing is typed. The take's shots go with it as context.point,
/// with the forward mode from Settings. Each shot shows on screen as it is taken (PointOverlay).
/// Points are physical pixels (GetCursorPos in this per-monitor DPI aware app), the space the service's
/// Windows shooter uses.
/// </summary>
public sealed class PointMarks
{
    readonly AgentClient client;
    readonly DispatcherQueue dispatcher;
    readonly Func<string> said;
    readonly Action<int> onShot;
    readonly PointOverlay overlay;
    // Rings the planner drew (mark_screen): their own overlay, so a take that begins or ends never clears them.
    readonly PointOverlay circles;
    DispatcherQueueTimer? clickTimer;
    bool buttonDown;
    DateTime lastShot = DateTime.MinValue;
    int taken;
    // Whether the user asked to mark: until then no click is watched and no word takes a shot.
    readonly MarkSession session = new();

    /// <summary>The batch the take's shots joined (from the first shot's answer).</summary>
    public string? Batch { get; private set; }

    public PointMarks(AgentClient client, DispatcherQueue dispatcher, Func<string> said, Action<int> onShot)
    {
        this.client = client;
        this.dispatcher = dispatcher;
        this.said = said;
        this.onShot = onShot;
        overlay = new PointOverlay(dispatcher);
        circles = new PointOverlay(dispatcher);
    }

    BoardOverlay? boards;
    /// <summary>The board as the result card avoids it (OutputFloat).</summary>
    internal BoardKeepOut? BoardKeepOut => boards?.KeepOut();
    BoardWatch? boardWatch;
    /// <summary>The board was cleared because its page scrolled or moved, or by Esc (HudModel.Board.cs says so in the bar).</summary>
    internal Action<BoardWatch.Reason>? BoardCleared { get; init; }

    /// <summary>A mark event, shown whoever's run it is: true when it was one.</summary>
    public bool Take(AgentEvent ev)
    {
        switch (ev)
        {
            case AgentEvent.Mark mk: Circle((int)Math.Round(mk.At.X), (int)Math.Round(mk.At.Y), mk.Label, mk.Seconds, mk.Strokes); return true;
            case AgentEvent.Board b: Board(b.Drawing, b.Clear); return true;
            default: return false;
        }
    }

    /// <summary>The planner wrote on the screen (src/point/board-mark.js), or asked to wipe it.</summary>
    public void Board(BoardDrawing? drawing, bool clear)
    {
        boards ??= new BoardOverlay(dispatcher);
        boardWatch ??= new BoardWatch(boards, dispatcher, r => BoardCleared?.Invoke(r));
        if (clear && drawing is null) { boards.Clear(); boardWatch.Stop(); return; }
        if (drawing is null) return;
        boards.Add(drawing, clear);
        boardWatch.Start();
    }

    /// <summary>The planner marked a spot (src/point/mark.js): a numbered ring, or its pen strokes, with the label under it, gone after <paramref name="seconds"/>.</summary>
    public void Circle(int x, int y, string? label, double seconds, IReadOnlyList<ScreenPoint[]>? strokes = null)
    {
        circles.Add(circles.Count + 1, x, y, label ?? "", strokes);
        circles.Finish(Math.Clamp(seconds, 2, 30));
    }

    /// <summary>A take starts. Marking the user asked for in a bare earlier take ("我来标注") carries on, with its batch.</summary>
    public void Begin()
    {
        session.Begin();
        if (session.Armed) return;
        Batch = null;
        taken = 0;
        overlay.Clear();
    }

    /// <summary>What is heard so far changed: a request to mark starts marking, a stop ends it and clears the marks,
    /// and while marking a new pointing word takes a shot.</summary>
    public void HeardSoFar(string text)
    {
        var (shoot, clear) = session.Heard(text, AppPrefs.Shared.PointShots);
        if (clear) { overlay.Clear(); circles.Clear(); }
        WatchClicks(session.Armed || AppPrefs.Shared.PointClickMarks);
        if (shoot) Shoot("voice");
        if (session.Armed || AppPrefs.Shared.PointShots) overlay.Heard(text.Trim());
    }

    /// <summary>The take ends with <paramref name="heard"/>: whether to send it, and its shots as context.point
    /// ({batch} or, while one is still on its way, {taken}). A bare request to mark or to stop is the bar's own
    /// and is not sent; marking then carries on (or stops) into the next take.</summary>
    public (bool Send, Dictionary<string, object?>? Point) Finish(string heard)
    {
        var send = session.End(heard);
        WatchClicks(session.Armed || AppPrefs.Shared.PointClickMarks);
        if (session.Armed) return (send, null);
        overlay.Finish();
        var r = new Dictionary<string, object?> { ["mode"] = AppPrefs.Shared.PointForwardMode == "paste" ? "paste" : "background" };
        if (Batch is not null) r["batch"] = Batch; else if (taken > 0) r["taken"] = taken;
        Batch = null; taken = 0;
        return (send, r);
    }

    /// <summary>Voice mode ended: marking ends with it, and rings still on screen fade.</summary>
    public void End()
    {
        session.Stop();
        WatchClicks(false);
        overlay.Finish();
    }

    /// <summary>Polls the left button only while marking; nothing is hooked or consumed.</summary>
    void WatchClicks(bool on)
    {
        if (on && clickTimer is null)
        {
            buttonDown = (GetAsyncKeyState(VK_LBUTTON) & 0x8000) != 0;
            clickTimer = dispatcher.CreateTimer();
            clickTimer.Interval = TimeSpan.FromMilliseconds(30);
            clickTimer.Tick += (_, _) =>
            {
                var down = (GetAsyncKeyState(VK_LBUTTON) & 0x8000) != 0;
                if (down && !buttonDown && session.Click(AppPrefs.Shared.PointClickMarks)) Shoot("click");
                buttonDown = down;
            };
            clickTimer.Start();
        }
        else if (!on && clickTimer is not null)
        {
            clickTimer.Stop();
            clickTimer = null;
        }
    }

    void Shoot(string source)
    {
        if ((DateTime.UtcNow - lastShot).TotalMilliseconds < 400) return;
        var ctx = PointerContext.Capture();
        if (ctx is null) return; // over the bar or another OpenSkydive window
        lastShot = DateTime.UtcNow;
        taken++;
        // early: the service answers once the raw capture is on disk, and the ring shows then.
        var body = new Dictionary<string, object?> { ["x"] = ctx.X, ["y"] = ctx.Y, ["source"] = source, ["early"] = true };
        var words = said().Trim();
        if (words.Length > 0) body["said"] = words;
        if (ctx.AppName is not null) body["app"] = ctx.AppName;
        if (ctx.WindowTitle is not null) body["window"] = ctx.WindowTitle;
        if (Batch is not null) body["batch"] = Batch;
        _ = Task.Run(async () =>
        {
            var r = await client.PointAsync(body);
            if (r is null) return;
            dispatcher.TryEnqueue(() =>
            {
                Batch ??= r.Value.Batch;
                try { overlay.Add(r.Value.N, ctx.X, ctx.Y, words); if (!session.Taking && !session.Armed) overlay.Finish(); } // the take ended first: fade it here
                catch (Exception e) { OpenSkydive.Win.Shell.CrashLog.Write("point overlay: not shown", e); }
                onShot(r.Value.N);
            });
        });
    }

    const int VK_LBUTTON = 0x01;
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vKey);
}

/// <summary>
/// What is under the pointer when the user starts speaking: physical pixel position, the app (process name)
/// and the window title, or null when the pointer is over one of OpenSkydive's own windows.
/// OPENSKYDIVE_POINTER="x,y" stands in for the pointer in scripted checks (like OPENSKYDIVE_VOICE_FILE).
/// </summary>
public sealed record PointerContext(int X, int Y, string? AppName, string? WindowTitle)
{
    public static PointerContext? Capture()
    {
        POINT p;
        var scripted = Environment.GetEnvironmentVariable("OPENSKYDIVE_POINTER")?.Split(',');
        if (scripted is { Length: 2 } && int.TryParse(scripted[0].Trim(), out var sx) && int.TryParse(scripted[1].Trim(), out var sy)) p = new POINT { X = sx, Y = sy };
        else if (!GetCursorPos(out p)) return null;
        var hwnd = WindowFromPoint(p);
        string? app = null, title = null;
        if (hwnd != IntPtr.Zero)
        {
            var top = GetAncestor(hwnd, GA_ROOT);
            GetWindowThreadProcessId(top, out var pid);
            if (pid == (uint)Environment.ProcessId) return null;
            try { app = Process.GetProcessById((int)pid).ProcessName; } catch { }
            var sb = new StringBuilder(256);
            if (GetWindowText(top, sb, sb.Capacity) > 0) title = sb.ToString();
        }
        return new PointerContext(p.X, p.Y, app, title);
    }

    /// <summary>The `context` object of POST /agent (src/agent/http.js); Windows points are physical pixels.</summary>
    public Dictionary<string, object?> Json()
    {
        var o = new Dictionary<string, object?> { ["pointer"] = new Dictionary<string, object?> { ["x"] = X, ["y"] = Y } };
        if (AppName is not null) o["app_name"] = AppName;
        if (WindowTitle is not null) o["window_title"] = WindowTitle;
        return o;
    }

    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X; public int Y; }
    const uint GA_ROOT = 2;
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder sb, int max);
}
