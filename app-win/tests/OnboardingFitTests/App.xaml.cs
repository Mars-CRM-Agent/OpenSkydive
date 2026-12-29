using System.Reflection;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Text;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media.Imaging;
using OpenSkydive.Win.Onboarding;
using OpenSkydive.Win.Shell;
using Windows.Graphics;
using Windows.Graphics.Imaging;

namespace OpenSkydive.FitTests;

/// <summary>`--out dir [--lang en-US|zh-Hans|zh-Hant|long] [--shots 1366x768@125,…] [--text-scale n] [--page name|notice]`; exit code 1 when anything is cut.</summary>
public partial class App : Application
{
    private readonly Grid _stage = new() { HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Top };
    private readonly TextBlock _probe = new();
    private readonly StringBuilder _log = new();
    private Window? _window;
    private string _out = ".";
    private string[] _shots = [];
    private int _checks, _bad, _badOffered;

    public App() => InitializeComponent();

    protected override async void OnLaunched(LaunchActivatedEventArgs e)
    {
        var code = 2;
        _out = Option("--out") ?? ".";
        Directory.CreateDirectory(_out);
        try { code = await RunAll(); }
        catch (Exception ex) { _log.AppendLine("CRASH " + ex); }
        File.WriteAllText(Path.Combine(_out, "result.txt"), _log.ToString());
        Environment.Exit(code);
    }

    private async Task<int> RunAll()
    {
        // A closed notice is reported as seen: nothing listens on this port, so no real service hears of it.
        Environment.SetEnvironmentVariable("OPENSKYDIVE_PORT", "9");
        // Off every screen and never activated, so a run does not disturb whoever uses the PC.
        _window = new Window { Content = new Grid { Children = { new Canvas { Opacity = 0, Children = { _probe } }, _stage } } };
        _window.AppWindow.MoveAndResize(new RectInt32(-20000, -20000, 1100, 760));
        _window.AppWindow.IsShownInSwitchers = false;
        _window.AppWindow.Show(activateWindow: false);

        var langs = (Option("--lang") ?? "en-US,zh-Hans,zh-Hant,long").Split(',');
        _shots = (Option("--shots") ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries);
        var sizes = Screen.All.GroupBy(s => s.Page(1000, 688)).ToList();
        _log.AppendLine($"text scale {new Windows.UI.ViewManagement.UISettings().TextScaleFactor * 100:0} %");
        foreach (var lang in langs)
        {
            UseLanguage(lang);
            foreach (var state in PageState.All.Where(p => Option("--page") is not { } only || p.Name.Contains(only)))
            {
                AppPrefs.Shared.Edition = state.Edition;
                var win = new OnboardingWindow(state.Page, () => { }, () => { }, () => { }, () => { });
                PageState.Freeze(win);
                var page = (FrameworkElement)win.Content;
                win.Content = null;
                _stage.Children.Clear();
                _stage.Children.Add(page);
                for (var i = 0; i < 200 && PageState.Loading(win); i++) await Task.Delay(10);
                if (state.Page == OnboardingWindow.PageSetup) await Task.Delay(700);
                state.Set?.Invoke(win);
                foreach (var size in sizes)
                {
                    (_stage.Width, _stage.Height) = size.Key;
                    await Settle();
                    await Judge(lang, state.Name, size.ToList());
                }
                win.Close();
            }
            await RunNotices(lang);
        }
        _log.AppendLine($"{_checks} layouts, {_bad} with something cut, {_badOffered} of them at a scale Windows offers");
        return _badOffered == 0 ? 0 : 1;
    }

    /// <summary>Checks the stage as it is laid out now, for the screens that give it this size.</summary>
    private async Task Judge(string lang, string name, List<Screen> screens, Func<IEnumerable<string>>? more = null)
    {
        List<string> issues = [];
        ClipCheck check = null!;
        // Only what stays cut counts: a page may still be one layout pass from its final sizes the first time.
        for (var round = 0; round < 2 && (round == 0 || issues.Count > 0); round++)
        {
            if (round > 0) { await Task.Delay(120); await Settle(); }
            check = new ClipCheck(_stage, _probe);
            check.Run();
            issues = [.. check.Issues.Distinct(), .. more?.Invoke() ?? []];
        }
        var offered = screens.Where(s => s.Offered).Select(s => s.Name).ToList();
        var names = string.Join(" ", offered.Count > 0 ? offered : screens.Select(s => s.Name));
        _checks++;
        if (issues.Count > 0) { _bad++; if (offered.Count > 0) _badOffered++; }
        _log.AppendLine($"{(issues.Count > 0 ? "FAIL" : "ok  ")} {(offered.Count > 0 ? "offered" : "beyond ")} {lang,-7} {name,-20} {_stage.Width:0}x{_stage.Height:0} text={check.TextShrink:0.00}{(check.Scrolls ? " scrolls" : "")} [{names}]");
        foreach (var issue in issues.Take(8)) _log.AppendLine("       " + issue);
        if (screens.FirstOrDefault(s => _shots.Contains(s.Name)) is { } shot)
        {
            await Task.Delay(350); // the icon file and a button's state change arrive after the layout
            await Save($"{lang}_{name}_{shot.Name.Replace('@', '_')}");
        }
    }

    private async Task Settle()
    {
        for (var i = 0; i < 3; i++)
        {
            _stage.UpdateLayout();
            var turn = new TaskCompletionSource();
            _stage.DispatcherQueue.TryEnqueue(DispatcherQueuePriority.Low, () => turn.SetResult());
            await turn.Task;
        }
    }

    private async Task Save(string name)
    {
        var bitmap = new RenderTargetBitmap();
        await bitmap.RenderAsync(_stage);
        var pixels = (await bitmap.GetPixelsAsync()).ToArray();
        using var file = File.Create(Path.Combine(_out, name + ".png")).AsRandomAccessStream();
        var png = await BitmapEncoder.CreateAsync(BitmapEncoder.PngEncoderId, file);
        png.SetPixelData(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Ignore, (uint)bitmap.PixelWidth, (uint)bitmap.PixelHeight, 96, 96, pixels);
        await png.FlushAsync();
    }

    /// <summary>"long" is English made 40 % longer, for the languages still to come (German and Russian run about that much longer).</summary>
    private static void UseLanguage(string lang)
    {
        Loc.Initialize(lang == "long" ? "en-US" : lang);
        if (lang != "long") return;
        var field = typeof(Loc).GetField("_active", BindingFlags.Static | BindingFlags.NonPublic)!;
        var words = (Dictionary<string, string>)field.GetValue(null)!;
        field.SetValue(null, words.ToDictionary(p => p.Key, p => p.Key.StartsWith("Demo_") || p.Key.StartsWith("Onb_Demo") ? p.Value : Longer(p.Value)));
    }

    private static string Longer(string text)
    {
        const string filler = " und noch einige weitere Worte dazu, damit es passt";
        var extra = (int)Math.Ceiling(text.Length * 0.4);
        var sb = new StringBuilder(text);
        while (extra > 0) { var n = Math.Min(extra, filler.Length); sb.Append(filler, 0, n); extra -= n; }
        return sb.ToString().TrimEnd();
    }

    private static string? Option(string name)
    {
        var args = Environment.GetCommandLineArgs();
        var i = Array.IndexOf(args, name);
        return i >= 0 && i + 1 < args.Length ? args[i + 1] : null;
    }
}
