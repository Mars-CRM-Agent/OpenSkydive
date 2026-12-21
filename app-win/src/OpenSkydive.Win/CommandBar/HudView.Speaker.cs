using Microsoft.UI;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Design.Controls;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The speaker button beside the Settings gear (macOS SpeakerToggle.swift): spoken feedback on or off
/// (<see cref="HudModel.ToggleVoiceFeedback"/>), remembered as the Settings &gt; Voice switch it mirrors. It redraws when
/// "别说话了" switches it too.
/// </summary>
public sealed partial class HudView
{
    Button CreateSpeakerButton()
    {
        var host = new Grid { Width = 40, Height = 40 };
        var disc = new Microsoft.UI.Xaml.Shapes.Ellipse { Width = 40, Height = 40, IsHitTestVisible = false };
        HudGlass.Dress(disc);
        host.Children.Add(disc);
        var icon = new FontIcon { FontSize = 18, Foreground = new SolidColorBrush(Colors.White) };
        host.Children.Add(icon);
        var btn = ControlPalette.CreateBareButton();
        btn.Width = btn.MinWidth = 40;
        btn.Height = btn.MinHeight = 40;
        btn.Content = host;
        btn.Name = "voiceFeedbackToggle";
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetAutomationId(btn, "voiceFeedbackToggle");
        void Redraw()
        {
            icon.Glyph = model.VoiceFeedbackOn ? "\uE767" : "\uE74F"; // Volume / Mute
            var tip = Loc.T(model.VoiceFeedbackOn ? "Bar_VoiceFeedbackMute" : "Bar_VoiceFeedbackUnmute");
            HoverTip.Attach(btn, tip);
            Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(btn, tip);
        }
        btn.Click += (_, _) => model.ToggleVoiceFeedback();
        model.VoiceFeedbackChanged += () => DispatcherQueue.TryEnqueue(Redraw);
        Redraw();
        return btn;
    }
}
