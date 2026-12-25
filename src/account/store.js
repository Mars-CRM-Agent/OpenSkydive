// The signed-in account on this machine (docs/account.md): one JSON file, mode 0600 (on Windows an
// ACL that grants the signed-in user alone, without inherited entries), holding the
// OpenSkydive device token, the last `account` answer and the user's cloud choices. Nothing here is
// ever written to the shared config file, so a config shared or pasted elsewhere carries no token.
import { readFileSync, writeFileSync, rmSync, mkdirSync, chmodSync, existsSync, renameSync, statSync } from "node:fs";
import { execFile } from "node:child_process";
import { dirname } from "node:path";

// Windows ignores the mode bits. The file gets a protected DACL with one entry, the current user's:
// no inherited entries and no explicit ones (a runner's temp folder adds SYSTEM and Administrators).
const ACL = `$u = [Security.Principal.WindowsIdentity]::GetCurrent().User
$a = New-Object Security.AccessControl.FileSecurity
$a.SetAccessRuleProtection($true, $false)
$a.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($u, 'FullControl', 'Allow')))
[IO.File]::SetAccessControl($args[0], $a)`;

// Asynchronous: PowerShell takes a third of a second to several seconds to start, and a synchronous
// call froze the whole service for that long on every save (an idle keep-alive socket could expire
// meanwhile, so the next account call failed with "fetch failed"). Resolves true once the ACL is set.
export function restrictToUser(file, { os = process.platform, run = execFile } = {}) {
  if (os !== "win32") return Promise.resolve(false);
  return new Promise((resolve) => {
    try {
      run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `& { ${ACL} } '${String(file).replaceAll("'", "''")}'`],
        { windowsHide: true, timeout: 15000 }, (err) => resolve(!err));
    } catch { resolve(false); } // the file stays in the user's own profile, readable by that user and admins
  });
}

// Two services can share one account file (a test kit starts two at once; each refreshes the account on
// start). A save that rewrote the file in place let the other process read it half written; load() then
// gave {} and that process's update() wrote the file back without the token (2026-12-24, the Air test
// kit). So a save off Windows replaces the file in one rename, and a read that finds the file but cannot
// parse it tries again for a moment before it gives up. It tries again only while the file changes: an
// empty or broken file that stays the same (an interrupted in-place save on Windows) reads as signed out at
// once. /health reads the token several times, and 20 waits on each read made it take 2.5 s on Windows,
// past the app's 1.5 s probe, so the app showed the service as stopped (2026-12-25, ROG).
const READ_TRIES = 20;
const stamp = (file) => { try { const s = statSync(file); return `${s.size}:${s.mtimeMs}`; } catch { return null; } };
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export class AccountStore {
  // restrict: the ACL step (tests pass a fake). Overwriting a file keeps its DACL, so it runs when a save
  // creates the file and on this process's first save (a file from a version that set no ACL).
  constructor(file, { restrict = restrictToUser, os = process.platform } = {}) {
    Object.assign(this, { file, restrict, os, restricted: null });
  }

  // {token, account, memory_sync, memory_sent} or {} when signed out or unreadable.
  load() {
    let last = null;
    for (let i = 0; i < READ_TRIES; i++) {
      const now = stamp(this.file);
      if (now === null) return {};
      if (now === this.unreadable || now === last) break; // unchanged since it failed to parse: not being saved
      try { const v = JSON.parse(readFileSync(this.file, "utf8")); this.unreadable = null; return v; } catch { last = now; pause(5); } // a save in another process
    }
    this.unreadable = last ?? this.unreadable;
    return {};
  }

  save(v) {
    const fresh = !this.restricted || !existsSync(this.file);
    mkdirSync(dirname(this.file), { recursive: true });
    const text = JSON.stringify(v, null, 1);
    if (this.os === "win32") {
      // In place: a rename would replace the file's DACL with the folder's inherited one on every save.
      writeFileSync(this.file, text, { mode: 0o600 });
    } else {
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, text, { mode: 0o600 });
      chmodSync(tmp, 0o600);
      renameSync(tmp, this.file);
    }
    if (fresh) this.restricted = this.restrict(this.file);
  }

  update(patch) {
    const next = { ...this.load(), ...patch };
    this.save(next);
    return next;
  }

  clear() { rmSync(this.file, { force: true }); }
}
