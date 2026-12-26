// Live benches keep the test copy's voice out of the room (2026-12-26: a test Mac's speakers reached a phone's
// microphone during another device's test). Neither way touches the installed app's settings or the system's
// default devices:
//   macOS   -voiceVolume <real>0</real> in the copy's argument domain (a bare 0 reads as a string and is ignored), so it
//           plays at zero; OPENSKYDIVE_SPEECH_WAV keeps what it said, and its transcription still reaches /events.
//   Windows OPENSKYDIVE_VOICE_DEVICE sends the copy's voice to the VB-Cable input, which no speaker plays and a
//           recording can take from "CABLE Output". Without VB-Cable the app would fall back to the default device,
//           so the run stops instead.
// A bench that must be heard (clips played to a real speaker and microphone) passes --aloud and runs while holding
// the rack-speaker lane: `test-queue run --lane rack-speaker …`, labelled as making sound. --rack-speaker <token>
// forwards that lease to a remote host, where HOSTQ_LEASE_TOKENS is not set.
import { execFileSync } from "node:child_process";

const win = process.platform === "win32";
const VIRTUAL = /BlackHole|VB-Audio|CABLE (?:In|Out)put|Loopback Audio|Soundflower/i;
const sh = (cmd, args) => { try { return execFileSync(cmd, args, { stdio: ["ignore", "pipe", "ignore"], timeout: 30_000 }).toString().trim(); } catch { return ""; } };
const argOf = (k) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };

/** Did the caller ask to be heard, and does it hold the rack-speaker lane? Exits with the reason otherwise. */
export function aloud() {
  if (!process.argv.includes("--aloud")) return false;
  const held = /(?:^|,)rack-speaker=/.test(process.env.HOSTQ_LEASE_TOKENS ?? "") || !!argOf("rack-speaker");
  if (!held) refuse("--aloud plays to a real speaker: run it under `test-queue run --lane rack-speaker` (label it as making sound) and pass --rack-speaker <lease token> on a remote host");
  return true;
}

/** Arguments for `open … --args` (macOS) that keep the test copy quiet, unless it is meant to be heard. */
export const macArgs = (heard = false) => (heard ? [] : ["-voiceVolume", "<real>0</real>"]);

/** Environment for the test copy that keeps it quiet: the speech track (macOS) or the VB-Cable device (Windows). */
export function quietEnv(speechWav, heard = false) {
  if (heard) return {};
  if (!win) return speechWav ? { OPENSKYDIVE_SPEECH_WAV: speechWav } : {};
  if (!cableOnWindows()) refuse("VB-Cable is not installed: the test copy would speak on the default device");
  return { OPENSKYDIVE_VOICE_DEVICE: "CABLE Input" };
}

/** The default output device's name, or "" when it cannot be read. */
export function defaultOutput() {
  if (!win) {
    try {
      const j = JSON.parse(sh("system_profiler", ["SPAudioDataType", "-json"]) || "{}");
      for (const bus of j.SPAudioDataType ?? []) for (const d of bus._items ?? []) if (d.coreaudio_default_audio_output_device === "spaudio_yes") return d._name;
    } catch {}
    return "";
  }
  return sh("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WIN_DEFAULT_OUT]);
}

/** Clip mode plays instructions to the default output: a virtual cable, or --aloud on the rack-speaker lane. */
export function requireVirtualOutput() {
  if (aloud()) return;
  const out = defaultOutput();
  if (!VIRTUAL.test(out)) refuse(`the default output is "${out || "unknown"}", not a virtual cable: clips and answers would play in the room. Use --voice-file, set a virtual cable as the default output, or pass --aloud on the rack-speaker lane`);
}

const cableOnWindows = () => /VB-Audio/i.test(sh("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
  "Get-CimInstance Win32_SoundDevice | ForEach-Object { $_.Name }"]));

function refuse(why) {
  console.error(`refused: ${why}`);
  process.exit(3);
}

// The default render endpoint's friendly name (Core Audio over COM, then its property in the registry).
const WIN_DEFAULT_OUT = `Add-Type @'
using System; using System.Runtime.InteropServices;
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(); int OpenPropertyStore(); [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int EnumAudioEndpoints(); [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice d); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator {}
public static class OsdDefaultOut { public static string Id() { IMMDevice d; string id;
  if (((IMMDeviceEnumerator)new MMDeviceEnumerator()).GetDefaultAudioEndpoint(0, 0, out d) != 0) return ""; d.GetId(out id); return id; } }
'@
$id = [OsdDefaultOut]::Id(); $key = $id.Substring($id.LastIndexOf('.') + 1)
$p = "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\MMDevices\\Audio\\Render\\$key\\Properties"
(Get-ItemProperty $p -ErrorAction SilentlyContinue).'{a45c254e-df1c-4efd-8020-67d146a850e0},2'`;
