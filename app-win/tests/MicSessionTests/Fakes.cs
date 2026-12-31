// Stand-ins for the parts of the app MicSession touches: a microphone whose driver opens as slowly as the check asks.
namespace OpenSkydive.Win.Shell
{
    static class CrashLog { public static void Write(string what, Exception? ex) { } }
}

namespace OpenSkydive.CommandBar
{
    enum SpeechTrouble { None, NoMic }

    static class VoiceTrace
    {
        public static bool On => false;
        public static long Ms => 0;
        public static void Write(string line) { }
    }

    sealed class MicCapture : IDisposable
    {
        public static readonly List<MicCapture> Opened = [];
        public static int Open, MostOpen;
        public static ManualResetEventSlim Driver = new(true);
        public static Exception? Refuse;

        public Action<byte[]>? Pcm;
        public Action<double>? Level;
        public Action<Action> ScheduleFallback { get; set; } = retry => retry();
        public SpeechTrouble LastFailureTrouble => SpeechTrouble.None;
        bool open;

        public string? Start(Action<byte[]> pcm, Action<double> level, string? file)
        {
            if (Refuse is { } ex) throw ex;
            Pcm = pcm;
            Level = level;
            lock (Opened) Opened.Add(this);
            open = true;
            MostOpen = Math.Max(MostOpen, Interlocked.Increment(ref Open));
            Driver.Wait();
            return null;
        }

        public void Dispose()
        {
            if (open) Interlocked.Decrement(ref Open);
            open = false;
        }

        public static void Reset()
        {
            Opened.Clear();
            Open = MostOpen = 0;
            Refuse = null;
            Driver = new(true);
        }
    }
}
