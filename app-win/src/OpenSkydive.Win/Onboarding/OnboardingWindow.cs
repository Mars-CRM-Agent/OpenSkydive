using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Onboarding;

/// <summary>
/// Six-page out-of-the-box onboarding window matching macOS OnboardingView visual language
/// (1000x688 incl. 28 DIP caption, animated ASCII 0/1 backdrop, filled pager dashes, 64px badge + 44pt
/// header): Welcome -> Edition -> Sign In (Convenient) or Connect your model (Geek) -> Setup &amp; Mic -> Try Voice
/// -> Shortcuts &amp; Done. Back (top left, from the second page on) goes one page back, so the edition can be re-picked.
/// </summary>
public sealed partial class OnboardingWindow : Window
{
    public const int PageWelcome = 0;
    public const int PageEdition = 1;
    /// <summary>Sign in for the Convenient edition, connect your own model for the Geek edition (AppPrefs.Edition).</summary>
    public const int PageAccount = 2;
    public const int PageSetup = 3;
    public const int PageVoice = 4;
    public const int PageShortcuts = 5;
    private const int PageCount = 6;

    private const int PageWidth = 1000, PageHeight = 688;
    private const double BackHeight = 26;
    /// <summary>What the window's own frame takes from the design size: a pixel or two on each side, 3 DIP at most.</summary>
    private const double Frame = 4;
    /// <summary>The one accent (the brand ring's ember, the Figma OB flow's buttons): main actions, step numbers,
    /// progress and warnings. Everything else is white or grey; green (WindowChrome.StatusGreen) only says "set up".</summary>
    internal static readonly Color Accent = WindowChrome.Hex(0xFD6C26);
    internal static readonly Color Ember = Accent;
    internal static readonly Color Secondary = Color.FromArgb(158, 255, 255, 255);
    internal static readonly Color RowInactive = Color.FromArgb(184, 255, 255, 255);
    /// <summary>Opaque dark behind a control on the bright glow; the same colour as macOS Onb.glowBacking.</summary>
    internal static readonly Color GlowBacking = WindowChrome.Hex(0x1A1A1D);

    private static readonly Windows.UI.ViewManagement.UISettings UiSettings = new();

    internal static Color SurfaceFill(byte alpha)
    {
        try
        {
            if (!UiSettings.AdvancedEffectsEnabled)
            {
                var v = (byte)Math.Clamp(11 + (int)Math.Round(alpha * (244.0 / 255.0)), 0, 255);
                return Color.FromArgb(255, v, v, (byte)Math.Min(255, v + 2));
            }
        }
        catch { }
        return Color.FromArgb(alpha, 255, 255, 255);
    }

    private readonly Action _onFinish;
    private readonly Action? _onOpenAgents;
    private readonly Action? _onOpenAccount;
    private readonly Action? _onOpenModel;
    private readonly OnboardingBackdrop _backdrop = new();
    private readonly StackPanel _pager = new() { Orientation = Orientation.Horizontal, Spacing = 8, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Top };
    private readonly Grid _stage = new();
    private readonly Grid _root;
    private readonly Grid _host;
    private readonly OnboardingFit _fit = new(PageWidth);
    private Button? _back;
    private bool _fitQueued;
    private readonly DispatcherTimer _timer = new() { Interval = TimeSpan.FromMilliseconds(33) };
    private double _demoTime;
    private int _page;

    private WelcomeDemoView? _welcomeDemo;
    private ShortcutsDemoView? _shortcutsDemo;
    private OnboardingAccountPage? _accountPage;
    private OnboardingVoicePage? _voicePage;
    private readonly List<(Border Row, FrameworkElement Icon, TextBlock Title)> _sceneRows = [];

    public OnboardingWindow(
        int startPage,
        Action onFinish,
        Action? onOpenAgents = null,
        Action? onOpenAccount = null,
        Action? onOpenModel = null)
    {
        _page = Math.Clamp(startPage, 0, PageCount - 1);
        _onFinish = onFinish;
        _onOpenAgents = onOpenAgents;
        _onOpenAccount = onOpenAccount;
        _onOpenModel = onOpenModel;

        WindowChrome.Configure(this, Loc.T("Onboarding_Title"), PageWidth, PageHeight, resizable: false);

        WindowFit.Follow(this, PageWidth, PageHeight);

        _root = new Grid { Children = { _backdrop.Element, _stage, _pager } };
        WindowChrome.AttachFixedCaption(this, _root);
        _host = new Grid
        {
            RequestedTheme = ElementTheme.Dark,
            Background = new SolidColorBrush(WindowChrome.Hex(0x0B0B0D)),
            Children = { _root }
        };
        _host.SizeChanged += (_, _) => FitPage();
        _fit.ContentChanged += FitPageSoon;
        UiSettings.TextScaleFactorChanged += OnTextScaleChanged;
        Content = _host;
        _timer.Tick += OnTick;
        ActiveHotkeys.Changed += OnHotkeysChanged;
        Closed += (_, _) =>
        {
            _timer.Stop();
            ActiveHotkeys.Changed -= OnHotkeysChanged;
            UiSettings.TextScaleFactorChanged -= OnTextScaleChanged;
            DisposeActivePages();
        };
        _timer.Start();

        Render();
    }

    /// <summary>
    /// Gives the page the window, up to the design size, and lets <see cref="_fit"/> choose the sizes on it. The pager
    /// and the back button move up with the page's top padding.
    /// </summary>
    private void FitPage()
    {
        double width = Room(PageWidth, _host.ActualWidth), height = Room(PageHeight, _host.ActualHeight);
        if (width <= 0 || height <= 0 || _stage.Children.Count == 0) return;
        (_root.Width, _root.Height) = (width, height);
        var extraTop = 0.0;
        if (_back is not null)
        {
            // Large Windows text makes the button taller; the page then starts lower.
            _back.Measure(new Windows.Foundation.Size(width, double.PositiveInfinity));
            extraTop = Math.Max(0, _back.DesiredSize.Height - _back.Margin.Top - BackHeight);
        }
        _fit.Apply((FrameworkElement)_stage.Children[0], width, height, extraTop);
        _pager.Margin = new Thickness(0, _fit.Of(44, 32), 0, 0);
        if (_back is not null) _back.Margin = new Thickness(40, _fit.Of(38, 30), 0, 0);
    }

    /// <summary>
    /// The design size also when only the frame is missing: those pixels are empty page edge, while text laid out two
    /// pixels narrower wraps in other places.
    /// </summary>
    private static double Room(double design, double actual) => actual >= design - Frame ? design : actual;

    private void FitPageSoon()
    {
        if (_fitQueued) return;
        _fitQueued = DispatcherQueue.TryEnqueue(() => { _fitQueued = false; FitPage(); });
    }

    /// <summary>Raised on a background thread.</summary>
    private void OnTextScaleChanged(Windows.UI.ViewManagement.UISettings sender, object args) => DispatcherQueue.TryEnqueue(FitPageSoon);

    private void OnHotkeysChanged()
    {
        if (_page is PageVoice or PageShortcuts) Render();
    }

    public void GoToPage(int page)
    {
        _page = Math.Clamp(page, 0, PageCount - 1);
        _demoTime = 0;
        Render();
    }

    private void DisposeActivePages()
    {
        _accountPage?.Dispose();
        _accountPage = null;
        _voicePage?.Dispose();
        _voicePage = null;
    }

    private void OnTick(object? sender, object e)
    {
        _demoTime += 0.033;
        _backdrop.Step(0.033);
        if (_page == PageWelcome)
        {
            _welcomeDemo?.Update(_demoTime);
            UpdateSceneRows(_demoTime);
        }
        else if (_page == PageShortcuts)
        {
            _shortcutsDemo?.Update(_demoTime, AppPrefs.Shared);
            UpdateSceneRows(_demoTime);
        }
    }

    private void UpdateSceneRows(double t)
    {
        var loop = t % 12.0;
        var activeIdx = Math.Min(2, (int)(loop / 4.0));
        for (var i = 0; i < _sceneRows.Count; i++)
        {
            var isActive = i == activeIdx;
            var (row, icon, title) = _sceneRows[i];
            row.Background = new SolidColorBrush(isActive ? SurfaceFill(36) : Colors.Transparent);
            title.Foreground = new SolidColorBrush(isActive ? Colors.White : RowInactive);
            icon.Opacity = isActive ? 1.0 : 0.72;
        }
    }

    private void Render()
    {
        DisposeActivePages();
        _backdrop.SetPage(_page);
        _pager.Children.Clear();
        for (var i = 0; i < PageCount; i++)
        {
            var idx = i;
            var hit = new Border
            {
                Padding = new Thickness(0, 6, 0, 6),
                Background = new SolidColorBrush(Colors.Transparent),
                Child = new Border
                {
                    Width = i == _page ? 28 : 18,
                    Height = 4,
                    CornerRadius = new CornerRadius(2),
                    Background = new SolidColorBrush(Color.FromArgb((byte)(i == _page ? 242 : 72), 255, 255, 255))
                }
            };
            _pager.Children.Add(MakeAccessibleButton(hit, Loc.Format("Onb_PageN", i + 1), () => GoToPage(idx)));
        }

        _sceneRows.Clear();
        _welcomeDemo = null;
        _shortcutsDemo = null;
        _stage.Children.Clear();
        _fit.Clear();
        _stage.Children.Add(_page switch
        {
            PageWelcome => BuildWelcomePage(),
            PageEdition => BuildEditionPage(),
            PageAccount when AppPrefs.Shared.Edition == "geek" => BuildGeekPage(),
            PageAccount => BuildAccountPage(),
            PageSetup => BuildSetupPage(),
            PageVoice => BuildVoicePage(),
            _ => BuildShortcutsPage()
        });
        _back = _page > 0 ? MakeBackButton(() => GoToPage(_page - 1)) : null;
        if (_back is not null) _stage.Children.Add(_back);
        FitPage();
    }
}
