using OpenSkydive.CommandBar;

// The command bar's text box against HudModel.Text: WinUI raises TextChanged after the key, so a refresh can run while
// the box is ahead of the model. These replay that order and check the box keeps every key in order.
static void Assert(bool cond, string msg)
{
    if (!cond) throw new Exception($"FAIL: {msg}");
}

// Replays keys into a box, with a refresh between each key and its TextChanged; returns what the box ends with.
static string Type(BarTextSync sync, string keys, Func<string, string, string?> refresh)
{
    var box = ""; var model = ""; var caret = 0;
    foreach (var k in keys)
    {
        box = box.Insert(caret, k.ToString()); caret++;          // the key lands in the box
        if (refresh(box, model) is { } written) { box = written; caret = 0; } // what the old code did: caret to start
        model = sync.FromBox(box);                               // TextChanged arrives
    }
    return box;
}

// 1. The old rule (write whenever box != model) scrambles typing: this is the reproduction.
{
    var got = Type(new BarTextSync(), "calc 23", (box, model) => box != model ? model : null);
    Assert(got != "calc 23", $"old rule reproduces the scramble (got '{got}')");
}

// 2. The new rule leaves the box alone while typing: every key stays, in order.
{
    var sync = new BarTextSync();
    var got = Type(sync, "Open Calculator, compute 23 times 19", (box, model) => sync.ToBox(box, model));
    Assert(got == "Open Calculator, compute 23 times 19", $"typing survives refreshes (got '{got}')");
}

// 3. Code's own changes still reach the box: prefill, voice draft, clear after submit.
{
    var sync = new BarTextSync();
    Assert(sync.ToBox("", "prefilled task") == "prefilled task", "prefill is written");
    sync.FromBox("prefilled task");
    Assert(sync.ToBox("prefilled task", "prefilled task") is null, "nothing to write when they agree");
    Assert(sync.ToBox("prefilled task", "") == "", "clear after submit is written");
    sync.FromBox("");
    Assert(sync.ToBox("", "voice draft") == "voice draft", "voice draft is written");
}

// 4. A refresh with no model change never writes, however far the box is ahead.
{
    var sync = new BarTextSync();
    sync.FromBox("ab");
    Assert(sync.ToBox("abcdef", "ab") is null, "box ahead of the model is typing in flight");
}

// 5. Code set the model to what the box already shows: agreed, no write.
{
    var sync = new BarTextSync();
    sync.FromBox("x");
    Assert(sync.ToBox("same", "same") is null, "no write when the box already shows the new model text");
    Assert(sync.Agreed == "same", "agreed text follows the model");
}

// 6. Chinese input: composed characters arrive as whole strings and are kept the same way.
{
    var sync = new BarTextSync();
    var box = "打开"; var model = sync.FromBox(box);
    box += "计算器";
    Assert(sync.ToBox(box, model) is null, "composition result ahead of the model is kept");
    Assert(sync.FromBox(box) == "打开计算器", "model takes the composed text");
}

Console.WriteLine("BarTextTests: all passed");
