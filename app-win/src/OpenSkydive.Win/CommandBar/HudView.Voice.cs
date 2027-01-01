using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Design.Controls;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The Voice capsule at the left of the status row and its dropdown card (macOS HUDView.status + VoiceMenu.swift):
/// The voice capsule ("&lt;model&gt;") keeps its full text; the Agent capsule after it is the one that truncates. Both cards share
/// the panel's extra room through <see cref="HudModel.Menu"/>.
/// </summary>
public sealed partial class HudView
{
    VoiceMenuCard voiceMenuCard = null!;
    readonly DropdownMorph voiceMorph;
    Button? voicePill;
    bool voiceMenuOpen;
    DateTime lastListAsk;

    VoiceMenuCard CreateVoiceMenu()
    {
        voiceMenuCard = new VoiceMenuCard(
            onClose: () => SetVoiceMenuOpen(false),
            openVoiceSettings: () => { VoiceMenuCard.RequestVoicePane(); onOpenSettings(); },
            openAccountSettings: () => { VoiceMenuCard.RequestAccountPane(); onOpenSettings(); });
        MarsVoice.Changed += () => DispatcherQueue.TryEnqueue(Refresh);
        AppPrefs.Shared.Changed += () => DispatcherQueue.TryEnqueue(() => { Refresh(); onLayoutChanged(); });
        LocalVoiceModels.Shared.Changed += () => DispatcherQueue.TryEnqueue(Refresh);
        model.MenusClosed += () => { voiceMenuOpen = false; agentMenuOpen = false; };
        LocalVoiceModels.Shared.Refresh();
        return voiceMenuCard;
    }

    public void SetVoiceMenuOpen(bool open)
    {
        if (voiceMenuOpen == open) return;
        if (open) { LocalVoiceModels.Shared.Refresh(); MarsVoice.Refresh(); agentMenuOpen = false; }
        voiceMenuOpen = open;
        Refresh();
    }

    void RefreshVoiceMenu()
    {
        // The list is read when the bar starts, often before the service is up: ask again once it answers.
        if (LocalVoiceModels.Shared.List is null && model.Health is { Ok: true } && DateTime.UtcNow - lastListAsk > TimeSpan.FromSeconds(2))
        {
            lastListAsk = DateTime.UtcNow;
            LocalVoiceModels.Shared.Refresh();
        }
        if (voiceMenuOpen) voiceMenuCard.Update();
        if (voicePill is not null && (voiceMenuOpen || agentMenuOpen) != tipSuppressed)
        {
            tipSuppressed = voiceMenuOpen || agentMenuOpen;
            HoverTip.Attach(voicePill, tipSuppressed ? "" : Loc.T("Bar_VoiceHelp"));
        }
        voiceMorph.SetOpen(voiceMenuOpen);
        voiceMorph.Sync();
    }

    /// <summary>A card needs the panel's extra room from before it opens until it has melted back.</summary>
    void Room(string menu, bool needed)
    {
        model.Menu(menu, needed);
        onLayoutChanged();
    }

    /// <summary>The Voice tip is off while a card is open: it would show over the card.</summary>
    bool tipSuppressed;

    Button MakeVoicePill()
    {
        var local = LocalVoiceModels.ModelId(AppPrefs.Shared.SpeechEngine) is not null;
        UIElement icon = local
            ? new FontIcon { Glyph = "\uE950", FontSize = 16, Foreground = new SolidColorBrush(Colors.White) }
            : CreateWaveformGlyph();
        var btn = ControlPalette.CreateBareButton();
        var text = Loc.Format("Bar_VoicePill", VoiceMenuCard.Title());
        btn.Content = MakeMenuPill(icon, text, voiceMorph, maxWidth: 300, textMax: 240);
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(btn, text);
        btn.Click += (_, _) => SetVoiceMenuOpen(!voiceMenuOpen);
        HoverTip.Attach(btn, Loc.T("Bar_VoiceHelp"));
        tipSuppressed = false;
        btn.SizeChanged += (_, _) => { agentMorph.Sync(); voiceMorph.Sync(); };
        voicePill = btn;
        return btn;
    }
}
