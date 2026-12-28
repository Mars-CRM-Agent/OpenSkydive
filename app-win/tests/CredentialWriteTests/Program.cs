// Issue #268: a refused Credential Manager write is reported and logged without the key; the Doubao card's Save
// is off while the key field is empty. Run on Windows: dotnet run --project app-win/tests/CredentialWriteTests
using OpenSkydive.Win.Shell;

static void Assert(bool cond, string msg)
{
    if (!cond) throw new Exception($"FAIL: {msg}");
}

const string fakeKey = "FAKE-KEY-not-a-real-secret-0000";
var lines = new List<string>();

// 1. A write that succeeds reports true and logs nothing.
Assert(CredentialWrite.Try("doubao", () => { }, lines.Add), "a good write reports true");
Assert(lines.Count == 0, "a good write logs nothing");

// 2. A refused write reports false and logs one line with the entry and the error code, never the key,
//    even when the exception text carries it.
var refused = new UnauthorizedAccessException($"vault said no to {fakeKey}") { HResult = unchecked((int)0x80070005) };
Assert(!CredentialWrite.Try("doubao", () => throw refused, lines.Add), "a refused write reports false");
Assert(lines.Count == 1, "a refused write logs one line");
Assert(lines[0].Contains("doubao") && lines[0].Contains("0x80070005"), $"the line names the entry and code: {lines[0]}");
Assert(!lines[0].Contains(fakeKey) && !lines[0].Contains("FAKE-KEY"), "the line never holds the key");

// 3. Save needs a key in the key field: empty and blank stay off.
foreach (var empty in new[] { null, "", "   ", "\t\n" }) Assert(!DoubaoSaveForm.CanSave(empty), $"'{empty}' keeps Save off");
Assert(DoubaoSaveForm.CanSave(fakeKey), "a key turns Save on");

// 4. Only a refused write puts a sentence on the card.
Assert(DoubaoSaveForm.ErrorKey(true) == "Voice_DoubaoSaveFailed", "a refused write shows the failure sentence");
Assert(DoubaoSaveForm.ErrorKey(false) is null, "a good write shows no error");

Console.WriteLine("CredentialWriteTests: all passed");
