using System.Reflection;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;
using Windows.Foundation;

namespace OpenSkydive.FitTests;

/// <summary>
/// The account notice window, with invented messages. Its height follows its text, so every screen is laid out at the
/// size the window asks for there. Its buttons are the only way to close it: each must be in view, outside the part
/// that scrolls, and the topmost thing at its middle and near its corners.
/// </summary>
public partial class App
{
    private const BindingFlags Hidden = BindingFlags.Instance | BindingFlags.NonPublic;
    private const string Details = " Everything you made stays on this PC, and a model of your own keeps working without a plan. You can change or cancel a plan at any time in Settings, under Account, where you also see what each task used.";
    private const string DetailsZh = "你做过的内容都留在这台电脑上，没有套餐时也可以继续使用自己的模型。你可以随时在“设置”的“账户”里更改或取消套餐，也能在那里看到每个任务用了多少积分。";

    private static readonly (string Name, bool Chat, int Extra)[] NoticeStates =
        [("notice-ok", false, 0), ("notice-chat", true, 0), ("notice-ok-long", false, 3), ("notice-chat-long", true, 3)];

    private static AccountNotice Invented(string lang, bool chat, int extra)
    {
        var chinese = lang.StartsWith("zh");
        var title = chinese ? "测试消息：试用还有 3 天到期" : "Test message: your trial ends in 3 days";
        var body = chinese
            ? "免费试用和积分将在 12 月 30 日到期。选择套餐可以继续使用托管模型和 Mars Voice，也可以接入你自己的模型。"
            : "Your free trial and its credits end on 30 December. Pick a plan to keep the hosted models and Mars Voice, or connect a model of your own.";
        body += string.Concat(Enumerable.Repeat(chinese ? DetailsZh : Details, extra));
        return new("fit-check", lang == "long" ? Longer(title) : title, lang == "long" ? Longer(body) : body, chat ? "support_chat" : null);
    }

    private static NoticeWindow NewNotice(AccountNotice notice, Action openSupport) =>
        (NoticeWindow)Activator.CreateInstance(typeof(NoticeWindow), Hidden, null, [notice, openSupport], null)!;

    private static (int Width, int Height) Design(NoticeWindow w) =>
        ((int, int))typeof(NoticeWindow).GetField("design", Hidden)!.GetValue(w)!;

    private async Task RunNotices(string lang)
    {
        foreach (var (name, chat, extra) in NoticeStates.Where(s => Option("--page") is not { } only || s.Name.Contains(only)))
        {
            var win = NewNotice(Invented(lang, chat, extra), () => { });
            var opened = Design(win);
            var page = (FrameworkElement)win.Content;
            win.Content = null;
            _stage.Children.Clear();
            _stage.Children.Add(page);
            foreach (var screen in Screen.All)
            {
                // A narrower window wraps its text again and asks for another height.
                for (var i = 0; i < 4; i++)
                {
                    var (w, h) = Design(win);
                    var size = screen.Page(w, h);
                    if (i > 0 && size == (_stage.Width, _stage.Height)) break;
                    (_stage.Width, _stage.Height) = size;
                    await Settle();
                }
                // The window opens at a size measured before its first layout, which only adds a button's padding (13 DIP).
                // Comparable only when this PC's own screen had room for the whole width when the window was made.
                var compare = screen is { Width: 3840, Scale: 100 } && win.AppWindow.ClientSize.Width >= (opened.Width - 4) * _stage.XamlRoot.RasterizationScale;
                await Judge(lang, name, [screen], () => ButtonIssues(_stage, chat ? 2 : 1).Concat(
                    compare && Math.Abs(opened.Height - Design(win).Height) > 16 ? [$"opens at {opened}, then becomes {Design(win)}"] : []));
            }
            win.Close();
        }
    }

    private static IEnumerable<string> ButtonIssues(Grid root, int expected)
    {
        var buttons = Below<Button>(root).ToList();
        if (buttons.Count != expected) yield return $"{buttons.Count} buttons, not {expected}";
        foreach (var button in buttons)
        {
            var name = AutomationProperties.GetName(button) is { Length: > 0 } n ? n : button.Content as string ?? (button.Content as TextBlock)?.Text;
            if (Above(button).TakeWhile(p => p != root).Any(p => p is ScrollViewer)) yield return $"button \"{name}\" is inside the part that scrolls";
            double w = button.ActualWidth, h = button.ActualHeight;
            foreach (var at in new[] { new Point(w / 2, h / 2), new Point(6, 6), new Point(w - 6, h - 6) })
            {
                var spot = button.TransformToVisual(root).TransformPoint(at);
                var inside = spot.X >= 0 && spot.Y >= 0 && spot.X < root.ActualWidth && spot.Y < root.ActualHeight;
                var top = VisualTreeHelper.FindElementsInHostCoordinates(button.TransformToVisual(null).TransformPoint(at), root).FirstOrDefault();
                if (!inside || top is null || (top != button && !Above(top).Contains(button)))
                    yield return $"button \"{name}\" cannot be clicked at {spot.X:0},{spot.Y:0} ({(inside ? top?.GetType().Name ?? "nothing there" : "outside the window")})";
            }
        }
    }

    private static IEnumerable<T> Below<T>(DependencyObject node)
    {
        for (var i = 0; i < VisualTreeHelper.GetChildrenCount(node); i++)
        {
            var child = VisualTreeHelper.GetChild(node, i);
            if (child is T found) yield return found;
            foreach (var deeper in Below<T>(child)) yield return deeper;
        }
    }

    private static IEnumerable<DependencyObject> Above(DependencyObject node)
    {
        for (var p = VisualTreeHelper.GetParent(node); p is not null; p = VisualTreeHelper.GetParent(p)) yield return p;
    }
}
