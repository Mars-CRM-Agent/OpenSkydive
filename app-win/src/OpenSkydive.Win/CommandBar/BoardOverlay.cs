using System.Numerics;
using System.Runtime.InteropServices;
using Microsoft.Graphics.Canvas;
using Microsoft.Graphics.Canvas.Geometry;
using Microsoft.Graphics.Canvas.Text;
using Microsoft.UI.Dispatching;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The screen board on Windows (docs/screen-board.md), the twin of BoardOverlay.swift: what the planner writes and
/// draws with mark_screen items, kept until the user clears it. Each drawing is one click-through, non-activating,
/// topmost layered window around it (like the point marks), drawn with Win2D in physical pixels; its items appear
/// one after another, about 70 ms apart, so a figure builds up as if written. BoardWatch hides the board while its
/// page is not in front and clears it when the page scrolls or moves.
/// </summary>
internal sealed partial class BoardOverlay
{
    readonly DispatcherQueue dispatcher;
    readonly List<BoardWindow> windows = [];
    DispatcherQueueTimer? reveal;

    public BoardOverlay(DispatcherQueue dispatcher) { this.dispatcher = dispatcher; }

    public bool IsEmpty => windows.Count == 0;
    /// <summary>How far the drawings moved with the page (physical pixels), and the drawings themselves (BoardKeepOut.cs).</summary>
    int OffsetY { get; set; }
    IEnumerable<BoardDrawing> Drawings => windows.Select(w => w.Board);
    public bool Hidden { get; private set; }
    /// <summary>The anchor of the newest drawing that has one.</summary>
    public BoardAnchor? Anchor => windows.LastOrDefault(w => w.Board.Anchor is not null)?.Board.Anchor;

    public void Add(BoardDrawing board, bool clearFirst)
    {
        if (clearFirst) Clear();
        var w = new BoardWindow(board);
        if (!w.Created) { CrashLog.Write($"board: window not created (error {Marshal.GetLastWin32Error()})", null); return; }
        windows.Add(w);
        while (windows.Count > 12) { windows[0].Dispose(); windows.RemoveAt(0); }
        var shown = 0;
        Step();
        reveal?.Stop();
        reveal = dispatcher.CreateTimer();
        reveal.Interval = TimeSpan.FromMilliseconds(70);
        reveal.Tick += (_, _) => Step();
        reveal.Start();

        void Step()
        {
            shown++;
            try { w.Render(shown, Hidden); } catch (Exception e) { reveal?.Stop(); CrashLog.Write("board: not drawn", e); return; }
            if (shown >= board.Items) reveal?.Stop();
        }
    }

    public void Clear()
    {
        reveal?.Stop(); reveal = null;
        foreach (var w in windows) w.Dispose();
        windows.Clear();
        Hidden = false;
        OffsetY = 0;
    }

    /// <summary>Out of sight while its page is not in front; the drawings stay and come back with it.</summary>
    /// <summary>A slight scroll moves the drawings with the page (dy in physical pixels; BoardWatch).</summary>
    public void SetOffset(int dy)
    {
        OffsetY = dy;
        foreach (var w in windows) w.Move(dy);
    }

    public void SetHidden(bool value)
    {
        if (value == Hidden || windows.Count == 0) return;
        Hidden = value;
        foreach (var w in windows) w.Show(!value);
    }

    sealed class BoardWindow : IDisposable
    {
        const string ClassName = "OpenSkydiveBoardWnd";
        const float Pad = 16;
        static bool registered;
        static readonly Layered.WndProc Proc = Layered.DefWindowProc;
        nint hwnd;
        readonly float left, top, width, height;
        public BoardDrawing Board { get; }

        public BoardWindow(BoardDrawing board)
        {
            Board = board;
            var xs = board.Paths.SelectMany(p => p.Points.Select(q => q.X)).Concat(board.Texts.SelectMany(t => new[] { t.X, t.X + TextWidth(t) })).ToArray();
            var ys = board.Paths.SelectMany(p => p.Points.Select(q => q.Y)).Concat(board.Texts.SelectMany(t => new[] { t.Y, t.Y + t.Lines.Length * t.Size * 1.3f })).ToArray();
            left = xs.Min() - Pad; top = ys.Min() - Pad; width = xs.Max() - left + Pad; height = ys.Max() - top + Pad;
            if (!registered) { Layered.Register(ClassName, Proc); registered = true; }
            hwnd = Layered.CreateWindowEx(0x00080000 | 0x00000020 | 0x00000008 | 0x00000080 | 0x08000000, // layered, transparent, topmost, tool, no-activate
                ClassName, "OpenSkydive Board", 0x80000000, 0, 0, 1, 1, 0, 0, Layered.GetModuleHandle(null), 0);
        }

        public bool Created => hwnd != 0;

        // Letters a full em wide for CJK, about 0.58 em otherwise: the service's own estimate (board.js textWidth).
        internal static float TextWidth(BoardText t) => t.Lines.Length == 0 ? 0 : t.Lines.Max(l => l.Sum(ch => ch >= 0x2E80 && ch <= 0x9FFF || ch >= 0xFF00 && ch <= 0xFFEF ? t.Size : t.Size * 0.58f));

        /// <summary>Draws the first `items` items; hidden keeps the window out of sight.</summary>
        public void Render(int items, bool hidden)
        {
            if (hwnd == 0) return;
            drawn = Math.Max(drawn, items);
            var device = CanvasDevice.GetSharedDevice();
            using var target = new CanvasRenderTarget(device, width, height, 96);
            using (var ds = target.CreateDrawingSession())
            {
                ds.Clear(Color.FromArgb(0, 0, 0, 0));
                ds.Antialiasing = CanvasAntialiasing.Antialiased;
                ds.TextAntialiasing = CanvasTextAntialiasing.Grayscale;
                Vector2 At(Vector2 p) => new(p.X - left, p.Y - top);
                foreach (var p in Board.Paths.Where(p => p.Item < items))
                {
                    using var style = new CanvasStrokeStyle { StartCap = CanvasCapStyle.Round, EndCap = CanvasCapStyle.Round, LineJoin = CanvasLineJoin.Round, DashStyle = p.Dashed ? CanvasDashStyle.Dash : CanvasDashStyle.Solid };
                    using var pb = new CanvasPathBuilder(device);
                    pb.BeginFigure(At(p.Points[0]));
                    foreach (var q in p.Points.Skip(1)) pb.AddLine(At(q));
                    pb.EndFigure(p.Fill is null ? CanvasFigureLoop.Open : CanvasFigureLoop.Closed);
                    using var g = CanvasGeometry.CreatePath(pb);
                    if (p.Fill is { } fill) ds.FillGeometry(g, fill);
                    ds.DrawGeometry(g, BoardDrawing.Halo(p.Color, 0.35), p.Width + 2.5f, style);
                    ds.DrawGeometry(g, p.Color, p.Width, style);
                }
                foreach (var t in Board.Texts.Where(t => t.Item < items))
                {
                    using var fmt = new CanvasTextFormat { FontFamily = "Microsoft YaHei UI", FontSize = t.Size, FontWeight = Microsoft.UI.Text.FontWeights.Medium, WordWrapping = CanvasWordWrapping.NoWrap };
                    var halo = BoardDrawing.Halo(t.Color, 0.6);
                    for (var i = 0; i < t.Lines.Length; i++)
                    {
                        var x = t.X - left; var y = t.Y - top + i * t.Size * 1.3f;
                        foreach (var (dx, dy) in new[] { (-1f, 0f), (1f, 0f), (0f, -1f), (0f, 1f) }) ds.DrawText(t.Lines[i], x + dx, y + dy, halo, fmt);
                        ds.DrawText(t.Lines[i], x, y, t.Color, fmt);
                    }
                }
            }
            Layered.Present(hwnd, target.GetPixelBytes(), (int)target.SizeInPixels.Width, (int)target.SizeInPixels.Height, (int)Math.Round(left), (int)Math.Round(top) + moved, !hidden);
        }

        int moved;
        /// <summary>Moves the window dy physical pixels from where it was drawn, without drawing it again.</summary>
        public void Move(int dy)
        {
            if (hwnd == 0 || dy == moved) return;
            moved = dy;
            HudWin32.SetWindowPos(hwnd, HudWin32.HWND_TOPMOST, (int)Math.Round(left), (int)Math.Round(top) + dy, 0, 0, 0x0001 | HudWin32.SWP_NOACTIVATE); // SWP_NOSIZE
        }

        int drawn;
        /// <summary>Back in sight it is drawn again with every item revealed so far (frames posted while hidden may be lost).</summary>
        public void Show(bool on)
        {
            if (hwnd == 0) return;
            if (!on) { Layered.ShowWindow(hwnd, 0); return; } // SW_HIDE
            try { Render(drawn, false); } catch (Exception e) { CrashLog.Write("board: not drawn", e); Layered.ShowWindow(hwnd, 4); } // SW_SHOWNOACTIVATE
        }

        public void Dispose() { if (hwnd != 0) { Layered.DestroyWindow(hwnd); hwnd = 0; } }
    }
}
