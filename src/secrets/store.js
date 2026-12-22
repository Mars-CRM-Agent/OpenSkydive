// Saved passwords for fill_password (field.js). The user saves a password once in the system's own store; OpenSkydive
// reads that one item only when a run fills it, and the system asks the user each time (or once with "Always Allow"):
//   macOS    the login Keychain: an internet password for the site's host (Keychain Access, Safari), else a generic
//            password whose service is the host. `security` raises the Keychain's own access prompt for the item.
//   Windows  a generic credential in the Credential Manager whose target is the host; a confirmation dialog in the
//            user's session asks before it is read.
// The password stays in this process: it is returned to the caller that types it and is never logged.
import { execFile } from "node:child_process";

export const hostOf = (site) => {
  const s = String(site ?? "").trim();
  if (!s) return "";
  try { return new URL(/^[a-z][\w+.-]*:\/\//i.test(s) ? s : `https://${s}`).hostname.replace(/^www\./, ""); } catch { return s; }
};

const run = (file, args, { input, timeout = 120000 } = {}) => new Promise((ok, fail) => {
  const child = execFile(file, args, { timeout, maxBuffer: 1 << 16, windowsHide: true }, (e, out) => (e ? fail(e) : ok(String(out))));
  if (input != null) { child.stdin.end(input); }
});

async function macRead(host, account, exec) {
  const acc = account ? ["-a", account] : [];
  for (const kind of ["find-internet-password", "find-generic-password"]) {
    for (const h of [host, `www.${host}`]) {
      try { return (await exec("/usr/bin/security", [kind, "-s", h, ...acc, "-w"])).replace(/\n$/, ""); } catch { /* next */ }
    }
  }
  return null;
}

// The PowerShell reads CredRead(target) after a Yes in a dialog; the password goes to stdout only.
const WIN_READ = `
$t = [Console]::In.ReadLine(); Add-Type -AssemblyName System.Windows.Forms
$m = "OpenSkydive 要填入你在凭据管理器里为 $t 保存的密码。允许吗？\`nOpenSkydive wants to fill the password you saved for $t in Credential Manager. Allow?"
if ([System.Windows.Forms.MessageBox]::Show($m, "OpenSkydive", "YesNo", "Question") -ne "Yes") { exit 3 }
Add-Type -Namespace W -Name C -MemberDefinition '[DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool CredRead(string t, int type, int f, out System.IntPtr c); [DllImport("advapi32.dll")] public static extern void CredFree(System.IntPtr c); [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct CRED { public int Flags; public int Type; public string TargetName; public string Comment; public long LastWritten; public int BlobSize; public System.IntPtr Blob; public int Persist; public int AttrCount; public System.IntPtr Attrs; public string Alias; public string User; }'
foreach ($n in @($t, "www.$t", "https://$t")) { $p = [IntPtr]::Zero
  if ([W.C]::CredRead($n, 1, 0, [ref]$p)) { $c = [Runtime.InteropServices.Marshal]::PtrToStructure($p, [type][W.C+CRED])
    [Console]::Out.Write([Runtime.InteropServices.Marshal]::PtrToStringUni($c.Blob, $c.BlobSize / 2)); [W.C]::CredFree($p); exit 0 } }
exit 4`;

async function winRead(host, exec) {
  try { return await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WIN_READ], { input: `${host}\n` }); } catch (e) {
    if (e.code === 3) throw new Error(`the user did not allow filling the saved password for ${host}`);
    return null;
  }
}

// The password saved for `site` (and `account`), or throws why it cannot be had. Never logs it.
export async function readSaved({ site, account } = {}, { os = process.platform, exec = run } = {}) {
  const host = hostOf(site);
  if (!host) throw new Error("fill_password needs site: the address the password is saved under");
  const pw = os === "darwin" ? await macRead(host, account, exec) : os === "win32" ? await winRead(host, exec) : null;
  if (!pw) {
    throw new Error(`no password saved for ${host}${account ? ` (${account})` : ""} in the ${os === "win32" ? "Credential Manager" : "Keychain"}, or the user did not allow reading it. ` +
      "Ask the user to save it there under the site's address, then try again. Never ask for the password itself.");
  }
  return pw;
}
