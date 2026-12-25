using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Windows.Foundation;

namespace OpenSkydive.Win.Onboarding;

/// <summary>
/// Makes a page fit the window it gets. With the design's room (1000x688 DIP) every size is the design's. In a smaller
/// window, or with larger Windows text, the space around things, icons, headlines and demo pictures give way together,
/// only as far as needed; body text keeps its size. What still does not fit scrolls, with the main button outside.
/// </summary>
internal sealed class OnboardingFit(double designWidth)
{
    private readonly List<Action> _setters = [];
    private readonly List<(ScrollViewer View, Grid Fill)> _scrollers = [];
    private double _room = 1;
    private double _across = 1;
    private double _extraTop;
    private bool _scrolls;

    /// <summary>Text or a state changed inside the page, so the fit may be another one.</summary>
    public event Action? ContentChanged;

    /// <summary>
    /// A size between <paramref name="design"/> (there is room) and <paramref name="tight"/> (as small as it gets). Whole DIPs:
    /// with fractions a text is measured a part of a pixel wider than it is laid out, wraps once more and loses its last line.
    /// </summary>
    public double Of(double design, double tight) => _room >= 1 ? design : Math.Round(tight + (design - tight) * _room);

    /// <summary>A width as its share of the window: the design's from the design width on, less in a narrower window.</summary>
    public double Across(double design) => _across >= 1 ? design : Math.Floor(design * _across);

    /// <summary>Beside a taller column: in the middle, but at the top when the page scrolls, where it is seen first.</summary>
    public VerticalAlignment Middle => _scrolls ? VerticalAlignment.Top : VerticalAlignment.Center;

    /// <summary>True with the design's room.</summary>
    public bool Roomy => _room >= 1;

    /// <summary>Sets sizes now and again whenever the room changes.</summary>
    public T Set<T>(T element, Action<T> set)
    {
        set(element);
        _setters.Add(() => set(element));
        return element;
    }

    /// <summary>A page's padding, under the pager and the back button.</summary>
    public Thickness Page(double top, double bottom, double right = 48) =>
        new(Across(48), Of(top, 62) + _extraTop, Across(right), Of(bottom, 16));

    /// <summary>Forgets the page that was shown.</summary>
    public void Clear()
    {
        _setters.Clear();
        _scrollers.Clear();
        _room = 1;
        _scrolls = false;
    }

    /// <summary>A demo drawn at a fixed size, scaled as one picture.</summary>
    public Viewbox Picture(FrameworkElement demo) => Set(new Viewbox { Child = demo, Stretch = Stretch.Uniform }, box =>
    {
        box.Width = Across(Of(demo.Width, demo.Width * 0.6));
        box.Height = Across(Of(demo.Height, demo.Height * 0.6));
        box.VerticalAlignment = Middle;
    });

    /// <summary>The part of a page that may scroll. Content shorter than the view is laid out over the whole view, as without it.</summary>
    public ScrollViewer Scroller(FrameworkElement content)
    {
        var fill = new Grid { Children = { content } };
        var view = new ScrollViewer
        {
            Content = fill,
            IsTabStop = false,
            HorizontalScrollMode = ScrollMode.Disabled,
            HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled,
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto
        };
        view.SizeChanged += (_, e) => { fill.MinHeight = e.NewSize.Height; ContentChanged?.Invoke(); };
        content.SizeChanged += (_, _) => ContentChanged?.Invoke();
        _scrollers.Add((view, fill));
        return view;
    }

    /// <summary>Finds the most room at which <paramref name="page"/> fits the size without scrolling; the tightest when none does.</summary>
    public void Apply(FrameworkElement page, double width, double height, double extraTop)
    {
        _across = Math.Min(1, width / designWidth);
        _extraTop = Math.Ceiling(extraTop);
        _scrolls = false;
        foreach (var (_, fill) in _scrollers) fill.MinHeight = 0;
        if (!Fits(page, width, height, 1))
        {
            double fits = 0, over = 1;
            _scrolls = !Fits(page, width, height, 0);
            if (!_scrolls)
                for (var i = 0; i < 5; i++)
                {
                    var middle = (fits + over) / 2;
                    if (Fits(page, width, height, middle)) fits = middle; else over = middle;
                }
            Resize(fits);
        }
        foreach (var (view, fill) in _scrollers) fill.MinHeight = view.ActualHeight;
        // Measured above without a height limit: the next layout pass measures with the real one.
        page.InvalidateMeasure();
    }

    private bool Fits(FrameworkElement page, double width, double height, double room)
    {
        Resize(room);
        page.Measure(new Size(width, double.PositiveInfinity));
        return page.DesiredSize.Height <= height + 0.5;
    }

    private void Resize(double room)
    {
        _room = room;
        foreach (var set in _setters) set();
    }
}
