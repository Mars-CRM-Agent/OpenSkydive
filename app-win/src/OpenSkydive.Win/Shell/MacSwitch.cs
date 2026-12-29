using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Automation.Peers;
using Microsoft.UI.Xaml.Automation.Provider;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using Windows.System;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// The macOS-style switch of every Settings row (<see cref="WindowChrome.MakeMacSwitch"/>). It used to be a bare Border,
/// which has no automation peer: screen readers and UI Automation could not find or flip any Settings switch (issue #65,
/// Settings › Browsers). This control is a toggle in the UIA tree, as WinUI's ToggleSwitch (control type Button with the
/// Toggle pattern), takes the name of its row (<see cref="WindowChrome.MakeLabeledRow"/>), takes keyboard focus and flips
/// with Space or Enter, as the macOS switch does with VoiceOver and keyboard navigation. It looks as before.
/// </summary>
public sealed partial class MacSwitch : ContentControl
{
    readonly Border track;
    readonly Border thumb;
    readonly Action<bool> onChanged;

    public bool IsOn { get; private set; }

    public MacSwitch(bool initial, Action<bool> onChanged)
    {
        IsOn = initial;
        this.onChanged = onChanged;
        thumb = new Border
        {
            Width = 15,
            Height = 15,
            CornerRadius = new CornerRadius(7.5),
            Background = new SolidColorBrush(Colors.White),
            VerticalAlignment = VerticalAlignment.Center
        };
        track = new Border { Width = 34, Height = 19, CornerRadius = new CornerRadius(9.5), Padding = new Thickness(2), Child = thumb };
        Content = track;
        Padding = new Thickness(0);
        IsTabStop = true;
        UseSystemFocusVisuals = true;
        Sync();
    }

    void Sync()
    {
        track.Background = new SolidColorBrush(IsOn ? WindowChrome.Hex(0x5E5E62) : WindowChrome.Hex(0x363638));
        thumb.HorizontalAlignment = IsOn ? HorizontalAlignment.Right : HorizontalAlignment.Left;
    }

    /// <summary>Shows a value that changed elsewhere (such as by asking for it in the command bar), without telling the owner.</summary>
    public void Show(bool on)
    {
        if (on == IsOn) return;
        IsOn = on;
        Sync();
        TellPeer(!on);
    }

    void TellPeer(bool was)
    {
        if (AutomationPeer.ListenerExists(AutomationEvents.PropertyChanged) && FrameworkElementAutomationPeer.FromElement(this) is { } peer)
            peer.RaisePropertyChangedEvent(TogglePatternIdentifiers.ToggleStateProperty, was ? ToggleState.On : ToggleState.Off, IsOn ? ToggleState.On : ToggleState.Off);
    }

    /// <summary>Flips the switch, as a click, Space, Enter or the UIA Toggle pattern does, and tells its owner.</summary>
    public void Flip()
    {
        IsOn = !IsOn;
        Sync();
        TellPeer(!IsOn);
        onChanged(IsOn);
    }

    protected override AutomationPeer OnCreateAutomationPeer() => new MacSwitchPeer(this);

    protected override void OnPointerPressed(PointerRoutedEventArgs e)
    {
        base.OnPointerPressed(e);
        e.Handled = true;
        Flip();
    }

    protected override void OnKeyDown(KeyRoutedEventArgs e)
    {
        if (e.Key is VirtualKey.Space or VirtualKey.Enter) { e.Handled = true; Flip(); return; }
        base.OnKeyDown(e);
    }
}

/// <summary>Shows <see cref="MacSwitch"/> to UI Automation as WinUI's ToggleSwitch does: a Button with the Toggle pattern.</summary>
sealed partial class MacSwitchPeer(MacSwitch owner) : FrameworkElementAutomationPeer(owner), IToggleProvider
{
    protected override object GetPatternCore(PatternInterface patternInterface) =>
        patternInterface == PatternInterface.Toggle ? this : base.GetPatternCore(patternInterface);

    protected override AutomationControlType GetAutomationControlTypeCore() => AutomationControlType.Button;

    protected override string GetClassNameCore() => "ToggleSwitch";

    protected override bool IsControlElementCore() => true;

    protected override bool IsContentElementCore() => true;

    public ToggleState ToggleState => owner.IsOn ? ToggleState.On : ToggleState.Off;

    public void Toggle() => owner.Flip();
}
