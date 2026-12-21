namespace OpenSkydive.CommandBar;

/// <summary>
/// Early voice actions (src/agent/early.js), as the macOS EarlyVoice.swift: every partial text of a voice take goes
/// to POST /agent/early, so an "open &lt;app&gt;" at its head starts while the user is still speaking. Each utterance
/// has its own key, so the next sentence is a new command, not a change of mind. An utterance's final text is posted
/// and answered before the take is checked and sent; a take discarded with Esc takes its action back.
/// </summary>
public sealed class EarlyVoice(AgentClient client)
{
    /// <summary>A partial longer than this no longer changes the head of the take.</summary>
    const int HeadChars = 80;
    readonly object gate = new();
    string take = Guid.NewGuid().ToString("N");
    int segment;
    string sent = "";
    string? pending;
    Task? posting;

    string Key => $"{take}-{segment}";

    public void NewTake()
    {
        lock (gate) { take = Guid.NewGuid().ToString("N"); segment = 0; sent = ""; pending = null; }
    }

    /// <summary>A partial: posted when it changed; while a post is out, only the newest waits.</summary>
    public void Heard(string text)
    {
        text = text.Trim();
        lock (gate)
        {
            if (text.Length == 0 || text.Length > HeadChars || text == sent) return;
            if (posting is { IsCompleted: false }) { pending = text; return; }
            Post(text);
        }
    }

    void Post(string text)
    {
        sent = text;
        var key = Key;
        posting = Task.Run(async () =>
        {
            await client.EarlyAsync(key, text);
            lock (gate)
            {
                if (pending is { } next && next != sent) { pending = null; Post(next); }
                else pending = null;
            }
        });
    }

    /// <summary>The utterance is over: posts its final text (await it before the take is checked and sent); the next
    /// utterance gets a new key.</summary>
    public Func<Task> Settle(string text)
    {
        string key;
        Task? before;
        lock (gate) { key = Key; before = posting; segment++; sent = ""; pending = null; }
        return async () => { if (before is not null) await before; await client.EarlyAsync(key, text); };
    }

    /// <summary>The take was discarded: its action is taken back.</summary>
    public void Drop()
    {
        string key;
        Task? before;
        lock (gate) { key = Key; before = posting; pending = null; }
        _ = Task.Run(async () => { if (before is not null) await before; await client.EarlyAsync(key, null, drop: true); });
    }
}
