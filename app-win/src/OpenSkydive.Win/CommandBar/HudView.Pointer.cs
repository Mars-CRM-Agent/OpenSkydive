using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using OpenSkydive.Win.Shell;
using Windows.UI;
using Microsoft.UI.Xaml.Media;

namespace OpenSkydive.CommandBar;

public sealed partial class HudView
{
    readonly MenuFlyout contextMenu = new() { ShouldConstrainToRootBounds = false };
    internal bool ContextMenuOpen => contextMenu.IsOpen;
    internal void CloseContextMenu() => contextMenu.Hide();

    void SetUpBarPointer()
    {
        // The TextBox owns its own context flyout, so share the bar menu with it.
        var style = new Style(typeof(MenuFlyoutPresenter));
        style.Setters.Add(new Setter(FrameworkElement.RequestedThemeProperty, ElementTheme.Dark));
        style.Setters.Add(new Setter(FrameworkElement.MinWidthProperty, 176d));
        style.Setters.Add(new Setter(Control.CornerRadiusProperty, new CornerRadius(14)));
        style.Setters.Add(new Setter(Control.PaddingProperty, new Thickness(4)));
        style.Setters.Add(new Setter(Control.BackgroundProperty, new SolidColorBrush(Color.FromArgb(250, 39, 39, 41))));
        contextMenu.MenuFlyoutPresenterStyle = style;
        contextMenu.Opening += (_, _) => PopulateMenu();
        Action? restoreMenu = null;
        contextMenu.Opened += (_, _) => restoreMenu = MagnifierSource.ExcludeMenu();
        contextMenu.Closed += (_, _) => { restoreMenu?.Invoke(); restoreMenu = null; };
        inputBox.ContextFlyout = barHost.ContextFlyout = contextMenu;

        // The drag follows the captured pointer and ends when the button comes up (HudWindow.Drag.cs).
        var dragging = false;
        barHost.PointerPressed += (_, e) =>
        {
            if (!e.GetCurrentPoint(barHost).Properties.IsLeftButtonPressed || e.OriginalSource is TextBox) return;
            if (model.IsListening) InputPressed?.Invoke(); // inputBox is hidden while listening: clicking the bar still takes keyboard so Esc works
            dragging = BarDragStarting?.Invoke(e.GetCurrentPoint(null).Position) == true && barHost.CapturePointer(e.Pointer);
            if (dragging) e.Handled = true;
        };
        barHost.PointerMoved += (_, _) => { if (dragging) BarDragMoved?.Invoke(); };
        void EndDrag() { if (!dragging) return; dragging = false; barHost.ReleasePointerCaptures(); BarDragEnded?.Invoke(); }
        barHost.PointerReleased += (_, _) => EndDrag();
        barHost.PointerCaptureLost += (_, _) => EndDrag();
    }

    void PopulateMenu()
    {
        var prefs = AppPrefs.Shared;
        var items = contextMenu.Items;
        items.Clear();
        void Add(string key, string glyph, Action run)
        {
            var item = new MenuFlyoutItem
            {
                Text = Loc.T(key), Icon = new FontIcon { Glyph = glyph, FontSize = 16 },
                CornerRadius = new CornerRadius(9), MinHeight = 36
            };
            item.Click += (_, _) => run();
            items.Add(item);
        }

        Add("Bar_Settings", "\uE713", onOpenSettings);
        items.Add(new MenuFlyoutSeparator());
        Add(prefs.ShowBarTools ? "Bar_HideTools" : "Bar_ShowTools", prefs.ShowBarTools ? "\uED1A" : "\uE7B3",
            () => { prefs.ShowBarTools = !prefs.ShowBarTools; prefs.Save(); });
        Add(prefs.BarLocked ? "Bar_Unlock" : "General_BarLock", prefs.BarLocked ? "\uE785" : "\uE72E",
            () => { prefs.BarLocked = !prefs.BarLocked; prefs.Save(); });

        if (contextMenu.Target == inputBox && typingStack.Visibility == Visibility.Visible)
        {
            var paste = inputBox.CanPasteClipboardContent;
            if (paste || inputBox.Text.Length > 0) items.Add(new MenuFlyoutSeparator());
            if (inputBox.SelectionLength > 0)
            {
                Add("Bar_Cut", "\uE8C6", inputBox.CutSelectionToClipboard);
                Add("Account_Copy", "\uE8C8", inputBox.CopySelectionToClipboard);
            }
            if (paste) Add("Bar_Paste", "\uE77F", inputBox.PasteFromClipboard);
            if (inputBox.SelectionLength < inputBox.Text.Length) Add("Bar_SelectAll", "\uE8B3", inputBox.SelectAll);
        }

        items.Add(new MenuFlyoutSeparator());
        Add("Word_Quit", "\uE7E8", () => HudModel.QuitApp?.Invoke());
    }
}
