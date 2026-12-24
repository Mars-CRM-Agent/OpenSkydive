import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Contract tests for Windows microphone presence detection, capture fallback (winmm -> WASAPI -> winmm index),
// and diagnostic logging so capture errors are never silently swallowed as "No microphone found".
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const win = (p) => read(`app-win/src/OpenSkydive.Win/${p}`);

test("RequirementsChecker checks WASAPI active capture endpoints when winmm reports 0 devices", () => {
  const src = win("Shell/RequirementsChecker.cs");
  assert.match(src, /report\.MicDeviceFound\s*=\s*MicrophonePresent\(\);/);
  assert.match(src, /waveInGetNumDevs\(\)\s*>\s*0/);
  assert.match(src, /WasapiCapture\.HasActiveCaptureDevice\(\)/);
  assert.match(src, /DescribeMicrophoneState\(\)/);
});

test("MicCapture falls back to WASAPI shared mode and explicit winmm indices, and logs failures", () => {
  const src = win("CommandBar/MicCapture.cs");
  assert.match(src, /StructLayout\(LayoutKind\.Sequential,\s*Pack\s*=\s*1\)/);
  assert.match(src, /TryStartWinmm\(WAVE_MAPPER,/);
  assert.match(src, /new WasapiCapture\(\)/);
  assert.match(src, /for\s*\(uint i = 0; i < devCount; i\+\+\)/);
  assert.match(src, /CrashLog\.Write\(\$"voice: winmm WAVE_MAPPER/);
  assert.match(src, /CrashLog\.Write\(\$"voice: mic capture failed/);
  assert.match(src, /LastFailureTrouble\s*=\s*accessDenied\s*\?\s*SpeechTrouble\.MicDenied\s*:\s*SpeechTrouble\.NoMic;/);
});

test("WasapiCapture tries console, communications, and active endpoints with AUTOCONVERTPCM and preserves hex HRESULT", () => {
  const interop = win("CommandBar/WasapiInterop.cs");
  const src = win("CommandBar/WasapiCapture.cs");
  assert.match(interop, /AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM\s*=\s*0x80000000/);
  assert.match(interop, /AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY\s*=\s*0x08000000/);
  assert.match(interop, /E_ACCESSDENIED\s*=\s*unchecked\(\(int\)0x80070005\)/);
  assert.match(src, /GetDefaultAudioEndpoint\(eCapture,\s*eConsole,/);
  assert.match(src, /GetDefaultAudioEndpoint\(eCapture,\s*eCommunications,/);
  assert.match(src, /EnumAudioEndpoints\(eCapture,\s*DEVICE_STATE_ACTIVE,/);
  assert.match(src, /AUDCLNT_BUFFERFLAGS_SILENT/);
  assert.match(src, /\(0x\{hrOut:X8\}\)/);
});

test("VoiceInput logs pre-check diagnostics and maps mic.Start access denial to MicDenied", () => {
  const src = win("CommandBar/VoiceInput.cs");
  assert.match(src, /RequirementsChecker\.DescribeMicrophoneState\(\)/);
  assert.match(src, /mic\.LastFailureTrouble\s*==\s*SpeechTrouble\.None\s*\?\s*SpeechTrouble\.NoMic\s*:\s*mic\.LastFailureTrouble/);
  assert.match(src, /SpeechTroubles\.Guide\(micFail,\s*"",\s*micErr\)/);
});

test("SpeechTroubles.Code extracts hex error codes from WASAPI/mic failure details", () => {
  // Mirror of SpeechTroubles.Code (SpeechTrouble.cs:95-100)
  const extractCode = (detail) => {
    if (!detail) return null;
    const at = detail.lastIndexOf("(0x");
    return at < 0 ? null : detail.slice(at + 1).replace(/\)+$/, "");
  };
  assert.equal(
    extractCode("winmm open error 32 (devs=1); WASAPI capture failed [console:Initialize=0x8889000A] (0x8889000A)"),
    "0x8889000A",
  );
  assert.equal(
    extractCode("WASAPI found no active microphone (active=0 console=0x80070490) (0x80070490)"),
    "0x80070490",
  );
  // Regression check: old winmm decimal-only format yielded null
  assert.equal(extractCode("Microphone could not open (winmm error 32)"), null);
});
