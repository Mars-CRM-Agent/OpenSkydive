using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The command bar's text box as tall as its one line, after the macOS bar's plain TextField. The WinUI template keeps
/// its border at least 32 DIP high whatever the box's own MinHeight and puts the text at the top of that, so the bar's
/// text sat about 5 DIP above the middle, with 7 DIP over a caption and 17 under the text (macOS: 13 and 13).
/// </summary>
static class BarText
{
    public static void Fit(TextBox box)
    {
        box.Resources["TextControlThemeMinHeight"] = 0.0;
        // The prompt is a TextBlock and the typed text is not: their line boxes differ, and from the top the text jumped
        // down as soon as something was typed. Both are centred instead.
        box.Loaded += (_, _) =>
        {
            foreach (var name in new[] { "ContentElement", "PlaceholderTextContentPresenter" })
                if (Find(box, name) is { } part) part.VerticalAlignment = VerticalAlignment.Center;
        };
    }

    static FrameworkElement? Find(DependencyObject root, string name)
    {
        for (var i = 0; i < VisualTreeHelper.GetChildrenCount(root); i++)
        {
            var child = VisualTreeHelper.GetChild(root, i);
            if (child is FrameworkElement el && el.Name == name) return el;
            if (Find(child, name) is { } found) return found;
        }
        return null;
    }
}
