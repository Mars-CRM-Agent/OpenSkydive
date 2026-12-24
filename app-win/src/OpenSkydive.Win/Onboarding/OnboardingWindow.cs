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
    /// <summary>The one accent (the brand ring's ember, the Figma OB flow's buttons): main actions, step numbers,
    /// progress and warnings. Everything else is white or grey; green (WindowChrome.StatusGreen) only says "set up".</summary>
    internal static readonly Color Accent = WindowChrome.Hex(0xFD6C26);
    internal static readonly Color Ember = Accent;
    internal static readonly Color Secondary = Color.FromArgb(158, 255, 255, 255);
    internal static readonly Color RowInactive = Color.FromArgb(184, 255, 255, 255);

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

        var root = new Grid
        {
            RequestedTheme = ElementTheme.Dark,
            Background = new SolidColorBrush(WindowChrome.Hex(0x0B0B0D)),
            Width = PageWidth,
            Height = PageHeight
        };
        root.Children.Add(_backdrop.Element);
        root.Children.Add(_stage);

        _pager.Margin = new Thickness(0, 44, 0, 0);
        root.Children.Add(_pager);

        WindowChrome.AttachFixedCaption(this, root);
        Content = FitToWindow(root);
        _timer.Tick += OnTick;
        ActiveHotkeys.Changed += OnHotkeysChanged;
        Closed += (_, _) =>
        {
            _timer.Stop();
            ActiveHotkeys.Changed -= OnHotkeysChanged;
            DisposeActivePages();
        };
        _timer.Start();

        Render();
    }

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
        if (_page > 0) _stage.Children.Add(MakeBackButton(() => GoToPage(_page - 1)));
    }

    private UIElement BuildWelcomePage()
    {
        var grid = new Grid { Padding = new Thickness(48, 86, 48, 36), RowSpacing = 20 };
        grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

        grid.Children.Add(MakeHeader(Loc.T("Onb_WelcomeTitle"), Loc.T("Onb_WelcomeSubtitle")));

        var mid = new Grid { ColumnSpacing = 44, VerticalAlignment = VerticalAlignment.Center };
        mid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(380) });
        mid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var features = new StackPanel { Spacing = 6, VerticalAlignment = VerticalAlignment.Center };
        features.Children.Add(AddSceneRow(MakeFeatureGlyph(0), Loc.T("Onb_Feature1"), 0));
        features.Children.Add(AddSceneRow(MakeFeatureGlyph(1), Loc.T("Onb_Feature2"), 1));
        features.Children.Add(AddSceneRow(MakeFeatureGlyph(2), Loc.T("Onb_Feature3"), 2));
        Grid.SetColumn(features, 0);
        mid.Children.Add(features);

        _welcomeDemo = new WelcomeDemoView();
        Grid.SetColumn(_welcomeDemo.Element, 1);
        mid.Children.Add(_welcomeDemo.Element);

        Grid.SetRow(mid, 1);
        grid.Children.Add(mid);

        var footer = new Grid();
        footer.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        footer.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var badge = MakeTrialPill(Loc.T("Onb_FreeTrialBadge"));
        badge.VerticalAlignment = VerticalAlignment.Center;
        footer.Children.Add(badge);

        var nextBtn = MakePrimaryButton(Loc.T("Onb_GetStarted"), wide: false, () => GoToPage(PageEdition));
        Grid.SetColumn(nextBtn, 1);
        footer.Children.Add(nextBtn);
        Grid.SetRow(footer, 2);
        grid.Children.Add(footer);
        UpdateSceneRows(0);
        return grid;
    }

    private UIElement BuildShortcutsPage()
    {
        var prefs = AppPrefs.Shared;
        var grid = new Grid { Padding = new Thickness(48, 86, 48, 36), RowSpacing = 20 };
        grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

        grid.Children.Add(MakeHeader(Loc.T("Onb_ShortcutsTitle"), Loc.T("Onb_ShortcutsSubtitle")));

        var mid = new Grid { ColumnSpacing = 44, VerticalAlignment = VerticalAlignment.Center };
        mid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(380) });
        mid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var rows = new StackPanel { Spacing = 6, VerticalAlignment = VerticalAlignment.Center };
        rows.Children.Add(AddSceneRow(MakeKeyChip(ActiveHotkeys.LauncherDisplay), Loc.T("Onb_KeyOpen"), 0, textMaxWidth: 175));
        rows.Children.Add(AddSceneRow(MakeKeyChip(ActiveHotkeys.VoiceKeyLabel(prefs.VoiceKey)), Loc.T("Onb_KeyVoice"), 1, textMaxWidth: 175));
        rows.Children.Add(AddSceneRow(MakeKeyChip(ActiveHotkeys.StopDisplay), Loc.T("Onb_KeyStop"), 2, textMaxWidth: 175));
        Grid.SetColumn(rows, 0);
        mid.Children.Add(rows);

        _shortcutsDemo = new ShortcutsDemoView();
        Grid.SetColumn(_shortcutsDemo.Element, 1);
        mid.Children.Add(_shortcutsDemo.Element);

        Grid.SetRow(mid, 1);
        grid.Children.Add(mid);

        var footer = new Grid();
        footer.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        footer.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        if (_onOpenAgents is not null)
        {
            var mcpLink = MakeSecondaryLink(Loc.T("Onb_AdvancedMcpLink"), () =>
            {
                _onFinish();
                _onOpenAgents();
            });
            mcpLink.HorizontalAlignment = HorizontalAlignment.Left;
            mcpLink.VerticalAlignment = VerticalAlignment.Center;
            footer.Children.Add(mcpLink);
        }

        var finishBtn = MakePrimaryButton(Loc.T("Onb_StartUsing"), wide: false, _onFinish);
        Grid.SetColumn(finishBtn, 1);
        footer.Children.Add(finishBtn);
        Grid.SetRow(footer, 2);
        grid.Children.Add(footer);
        UpdateSceneRows(0);
        return grid;
    }

    private Border AddSceneRow(FrameworkElement lead, string title, int sceneIndex, double textMaxWidth = double.PositiveInfinity) =>
        CreateSceneRow(_sceneRows, lead, title, sceneIndex, textMaxWidth, idx => _demoTime = idx * 4.0);
}
