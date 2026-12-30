// The planner's own "not done" over a state the verdict judged done. A planner that doubted what it saw (an empty line
// it thought it saw above its text, a save it thought it missed) ended the run not done while the verdict, reading the
// app blind to the run, said every part was shown: the text was in the right document and the run counted as failed
// (scheduling bench, Windows and macOS, 2026-12-30). Such an answer goes back once, with the verdict, to look again;
// the run ends done only when the planner then says so and a verdict agrees, so neither one alone decides.
export function doubted(run) {
  const v = run.verifier, why = v?.doneText;
  if (!why || run.doubtAsked) return null;
  run.doubtAsked = true; v.doneText = null;
  return "A check of the app's state, which does not see your steps, says every part of the request is shown:\n" +
    `${String(why).slice(-1200)}\nYou answered that the task is not done. Observe the app again with screenshot true and ` +
    "compare what it shows with every part of the request. If it shows what was asked, answer that it is done. If it " +
    "does not, fix it in the app, or say exactly what is still wrong.";
}
