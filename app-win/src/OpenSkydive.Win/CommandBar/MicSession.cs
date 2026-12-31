using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>Serialize native open, fallback and close without blocking the window or sharing handles across takes.</summary>
internal sealed class MicSession
{
    readonly TaskFactory devices = new(new ConcurrentExclusiveSchedulerPair(TaskScheduler.Default, 1).ExclusiveScheduler);
    volatile MicCapture? current;

    public SpeechTrouble LastFailureTrouble => current?.LastFailureTrouble ?? SpeechTrouble.None;

    public Task<string?> StartAsync(Action<byte[]> pcm, Action<double> level, string? file)
    {
        Stop();
        var capture = new MicCapture();
        current = capture;
        bool Active() => ReferenceEquals(current, capture);
        capture.ScheduleFallback = retry => devices.StartNew(() => { if (Active()) retry(); });
        return devices.StartNew<string?>(() =>
        {
            if (!Active()) return null;
            try
            {
                var started = VoiceTrace.Ms;
                var error = capture.Start(data => { if (Active()) pcm(data); },
                    value => { if (Active()) level(value); }, file);
                if (VoiceTrace.On) VoiceTrace.Write($"microphone open {VoiceTrace.Ms - started}ms");
                return error;
            }
            catch (Exception ex)
            {
                CrashLog.Write("voice: microphone open failed", ex);
                return $"Microphone unavailable (0x{ex.HResult:X8})";
            }
        });
    }

    public void Stop()
    {
        var capture = current;
        if (capture is null) return;
        current = null; // Mute callbacks immediately, even while a driver is still opening.
        devices.StartNew(capture.Dispose);
    }
}
