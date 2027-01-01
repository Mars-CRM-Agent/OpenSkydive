using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.CommandBar;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Onboarding;

/// <summary>Voice capture, agent run dispatch, SSE tracking and failure fallbacks for <see cref="OnboardingVoicePage"/>.</summary>
internal sealed partial class OnboardingVoicePage
{
    private async Task CheckMicModeAsync()
    {
        var r = await RequirementsChecker.CheckAsync();
        if (_disposed || r.MicReady) return;
        _dispatcher.TryEnqueue(() =>
        {
            if (_disposed) return;
            _micBtn.Visibility = Visibility.Collapsed;
            _typeRow.Visibility = Visibility.Visible;
            _statusDetail.Text = Loc.T("Onb_VoiceNoMicDetail");
        });
    }

    private void SubmitTypedTask()
    {
        var text = _typeBox.Text.Trim();
        if (text.Length == 0) return;
        _typeBox.Text = "";
        _ = RunPromptAsync(text, typed: true);
    }

    private void ToggleMic()
    {
        if (_listening)
        {
            _voice.FinishNow();
            _idleGuard.Stop();
            return;
        }
        StartListening();
    }

    private void StartListening()
    {
        _fallbackActions.Children.Clear();
        _hasSpeech = false;
        _listening = true;
        UpdateMicButton();
        _meter.Visibility = Visibility.Visible;
        _meter.SetAnimating(true);
        SetStatus(Loc.T("Voice_Listening"), Loc.T("Onb_VoiceSpeakNow"), Colors.White);

        var serviceUrl = $"http://127.0.0.1:{AppPrefs.Shared.ServicePort}";
        _idleGuard.Start();
        _voice.Start(
            serviceUrl,
            continuous: false,
            onPartial: partial =>
            {
                if (!string.IsNullOrWhiteSpace(partial))
                {
                    _hasSpeech = true;
                    SetStatus($"“{partial}”", Loc.T("Onb_VoiceReleaseToSend"), Colors.White);
                }
            },
            onUtterance: utt =>
            {
                var said = utt.Trim();
                if (said.Length == 0) return;
                _hasSpeech = true;
                StopListening();
                _ = RunPromptAsync(said);
            },
            onLevel: level =>
            {
                for (var i = 0; i < _levels.Length - 1; i++) _levels[i] = _levels[i + 1];
                _levels[^1] = Math.Clamp(level, 0.12, 1.0);
                _meter.UpdateLevels(_levels);
            },
            onEnd: (final, err) =>
            {
                _idleGuard.Stop();
                _listening = false;
                _meter.SetAnimating(false);
                _meter.Visibility = Visibility.Collapsed;
                UpdateMicButton();

                if (!string.IsNullOrEmpty(err))
                {
                    SetStatus(Loc.T("Onb_VoiceMicFailed"), err, OnboardingWindow.Accent);
                    ShowMicFallbacks();
                    return;
                }
                var said = (final ?? "").Trim();
                if (said.Length == 0)
                {
                    SetStatus(Loc.T("Onb_VoiceNothingHeard"), Loc.T("Onb_VoiceTryAgainHint"), OnboardingWindow.Secondary);
                    return;
                }
                _ = RunPromptAsync(said);
            });
    }

    private void StopListening()
    {
        _idleGuard.Stop();
        _listening = false;
        _voice.Stop();
        _meter.SetAnimating(false);
        _meter.Visibility = Visibility.Collapsed;
        UpdateMicButton();
    }

    /// <summary>Starts <paramref name="instruction"/>: the example (own false) or the user's own task (typed, a
    /// template or spoken). The service's final event decides the own task's outcome, never the Next button.</summary>
    private async Task RunPromptAsync(string instruction, bool own = true, bool typed = false)
    {
        if (_listening) StopListening();
        _runOwn = own;
        if (own) (_lastOwnTask, _lastOwnTyped) = (instruction, typed);
        _fallbackActions.Children.Clear();
        SetStatus(Loc.Format("Onb_VoiceRunning", instruction), Loc.T("Bar_Planning"), Colors.White);

        var res = await _client.RunAsync(instruction, new() { ["input"] = typed ? "typed" : "dictated" }, thread: "new", onboarding: own);
        _dispatcher.TryEnqueue(() =>
        {
            if (_disposed) return;
            if (!res.Started)
            {
                SetStatus(Loc.T("Onb_VoiceServiceError"), res.Value, OnboardingWindow.Accent);
                _fallbackActions.Children.Add(OnboardingWindow.MakeActionPill(Loc.T("Update_Retry"), () => _ = RunPromptAsync(instruction, own, typed)));
                return;
            }
            _activeRunId = res.Value;
        });
    }

    private async Task FollowEventsAsync(CancellationToken ct)
    {
        await foreach (var ev in _client.EventsAsync(ct))
        {
            _dispatcher.TryEnqueue(() =>
            {
                if (_disposed) return;
                if (ev is AgentEvent.Step step && (_activeRunId is null || step.RunId == _activeRunId))
                {
                    var line = HudModel.DescribeStep(step.Action, step.App, step.Label);
                    SetStatus(Loc.T("Onb_VoiceExecuting"), line, Colors.White);
                }
                else if (ev is AgentEvent.Final fin && (_activeRunId is null || fin.RunId == _activeRunId))
                {
                    _activeRunId = null;
                    if (fin.Ok)
                    {
                        _succeeded = true;
                        UpdateMicButton();
                        var cleaned = (fin.Result ?? "").Replace("**", "").Trim();
                        if (_runOwn) OwnSucceeded = true;
                        SetStatus(Loc.T(_runOwn ? "Onb_OwnTaskDone" : "Onb_VoiceSuccessTitle"), string.IsNullOrWhiteSpace(cleaned) ? Loc.T("Bar_Done") : cleaned, WindowChrome.StatusGreen);
                        _fallbackActions.Children.Clear();
                    }
                    else
                    {
                        if (_runOwn) OwnSucceeded = false;
                        SetStatus(Loc.T("Onb_VoiceRunFailed"), fin.Result, OnboardingWindow.Accent);
                        ShowRunFallbacks(fin.Code);
                    }
                }
            });
        }
    }

    private void ShowMicFallbacks()
    {
        _fallbackActions.Children.Clear();
        _fallbackActions.Children.Add(OnboardingWindow.MakeActionPill(Loc.T("Req_OpenMicSettings"), RequirementsChecker.OpenMicrophoneSettings));
        _fallbackActions.Children.Add(OnboardingWindow.MakeActionPill(Loc.T("Onb_VoiceTryTextFallback"), () => _ = RunPromptAsync(Loc.T("Onb_Prompt1"), own: false), accent: false));
    }

    private void ShowRunFallbacks(string? code)
    {
        _fallbackActions.Children.Clear();
        if (code is "no_model" or "no_plan")
            _fallbackActions.Children.Add(OnboardingWindow.MakeActionPill(Loc.T("Onb_GoSignIn"), _onGoToAccount));
        else if (_runOwn && _lastOwnTask is { } task)
        {
            _statusDetail.Text = $"{_statusDetail.Text}\n{Loc.T("Onb_OwnTaskFailHint")}".Trim();
            _fallbackActions.Children.Add(OnboardingWindow.MakeActionPill(Loc.T("Update_Retry"), () => _ = RunPromptAsync(task, typed: _lastOwnTyped)));
        }
        else
            _fallbackActions.Children.Add(OnboardingWindow.MakeActionPill(Loc.T("Update_Retry"), () => _ = RunPromptAsync(Loc.T("Onb_Prompt1"), own: false)));
    }

    private void UpdateMicButton()
    {
        _micBtnIcon.Glyph = _listening ? "\uE71A" : "\uE720";
        var label = Loc.T(_listening ? "Onb_VoiceStopBtn" : _succeeded ? "Onb_VoiceTryAnotherBtn" : "Onb_VoiceStartBtn");
        _micBtnLabel.Text = label;
        AutomationProperties.SetName(_micBtn, label);
    }

    private void SetStatus(string title, string detail, Color titleColor)
    {
        _statusTitle.Text = title;
        _statusTitle.Foreground = new SolidColorBrush(titleColor);
        _statusDetail.Text = detail;
    }
}
