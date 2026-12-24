// The resident osascript worker (src/osa/pool.js): one `osascript -l JavaScript` process that
// runs many scripts, so OpenSkydive no longer starts a new osascript, and a new WindowServer
// client, per call. Requests arrive on stdin and replies leave on stdout, one JSON object per
// line: {id, lang: "js"|"as", src, argv} -> {id, ok, out} | {id, ok: false, err}.
// A JXA script keeps the shape it has under `osascript -e`: optional top-level code and a
// `function run(argv)` whose return value is the output. AppleScript runs through NSAppleScript
// in this process, and its result is printed the way osascript prints it.
// stdin closing (the service went away) ends the loop, so a worker never outlives its owner.
ObjC.import("Foundation");

function asText(d) {
  if (!d || d.isNil()) return "";
  const t = d.descriptorType;
  if (t === 0x6c697374) { // 'list'
    const items = [];
    for (let i = 1; i <= d.numberOfItems; i++) items.push(asText(d.descriptorAtIndex(i)));
    return items.join(", ");
  }
  if (t === 0x74727565) return "true"; // 'true'
  if (t === 0x66616c73) return "false"; // 'fals'
  if (t === 0x6e756c6c) return ""; // 'null'
  if (t === 0x656e756d || t === 0x74797065) { // 'enum' / 'type': missing value and constants
    const v = d.typeCodeValue;
    if (v === 0x6d736e67) return "missing value"; // 'msng'
  }
  const s = d.stringValue;
  return s && !s.isNil() ? ObjC.unwrap(s) : "";
}

// The error out-parameter of executeAndReturnError crashes JXA (segfault on reading it), so a
// runtime error is caught in AppleScript itself and returned behind a marker. The scripts carry no
// handlers or `use` lines, which a try block could not hold.
const MARK = "\u001eOSAERR";
function runAppleScript(src) {
  const wrapped = `try\n${src}\non error errMsg number errNum\nreturn (character id 30) & "OSAERR" & errNum & (character id 30) & errMsg\nend try`;
  const script = $.NSAppleScript.alloc.initWithSource($(wrapped));
  const res = script.executeAndReturnError(null);
  if (res.isNil()) throw new Error("syntax error: the AppleScript did not compile");
  const out = asText(res);
  if (!out.startsWith(MARK)) return out;
  const [num, msg] = out.slice(MARK.length).split("\u001e");
  throw new Error(`execution error: ${msg} (${num})`);
}

// A script runs as osascript would run it: top-level code first, then its run(argv) handler when it
// declares one, else the value of its last statement. JXA evaluates eval code in the global scope:
// a script's `const` and `let` stay inside its eval, while its functions (run included) become
// globals that the next script's declarations replace. So the global run is put back to this
// worker's own before each script, and a different run afterwards is the script's handler.
let SELF = null;
function runJxa(src, argv) {
  run = SELF; // eslint-disable-line no-global-assign
  const last = (0, eval)(src);
  const handler = run !== SELF ? run : null;
  run = SELF; // eslint-disable-line no-global-assign
  const v = handler ? handler(argv) : last;
  if (v === undefined || v === null) return "";
  return typeof v === "string" ? v : typeof v === "object" ? JSON.stringify(v) : String(v);
}

// This process never runs its run loop on its own, so AppKit state that arrives as notifications
// (NSWorkspace runningApplications, frontmostApplication) would keep the values of its first read:
// an app started later is missing and the front app never changes (issue #215). One pass of the run
// loop before each script brings it up to date.
function fresh() {
  $.NSRunLoop.currentRunLoop.runModeBeforeDate($.NSDefaultRunLoopMode, $.NSDate.date);
}

function reply(obj) {
  const data = $(JSON.stringify(obj) + "\n").dataUsingEncoding($.NSUTF8StringEncoding);
  $.NSFileHandle.fileHandleWithStandardOutput.writeData(data);
}

function run() {
  SELF = run;
  const input = $.NSFileHandle.fileHandleWithStandardInput;
  let buf = "";
  reply({ ready: true });
  for (;;) {
    const chunk = input.availableData;
    if (Number(chunk.length) === 0) return ""; // EOF: the service is gone
    buf += ObjC.unwrap($.NSString.alloc.initWithDataEncoding(chunk, $.NSUTF8StringEncoding));
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (!line.trim()) continue;
      let req;
      try { req = JSON.parse(line); } catch (e) { reply({ id: null, ok: false, err: `bad request: ${e.message}` }); continue; }
      try {
        fresh();
        const out = req.lang === "as" ? runAppleScript(req.src) : runJxa(req.src, (req.argv || []).map(String));
        reply({ id: req.id, ok: true, out });
      } catch (e) {
        reply({ id: req.id, ok: false, err: String(e && e.message ? e.message : e) });
      }
    }
  }
}
