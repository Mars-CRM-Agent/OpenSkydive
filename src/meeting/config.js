// Meeting assistant configuration and founder-pending switches (Item 1399).
// Policy choices remain easy-to-change toggles (env or POST /meeting/config) rather than hardcoded.
import { release } from "node:os";

export const DISCLOSURE_MODES = ["confirm_and_badge", "chat_notice", "none"];
export const RAW_RECORDING_POLICIES = ["upload_and_keep", "transcript_only", "auto_delete_30d"];
export const BILLING_POOLS = ["openskydive", "mars"];
export const TRANSCRIPTION_ENGINES = ["auto", "apple", "mars"];

export const KNOWN_MEETING_APPS = [
  { bundleId: "com.tencent.meeting", name: "Tencent Meeting" },
  { bundleId: "us.zoom.xos", name: "Zoom" },
  { bundleId: "com.google.Chrome", name: "Google Chrome" },
  { bundleId: "com.apple.FaceTime", name: "FaceTime" },
  { bundleId: "com.tencent.xinWeChat", name: "WeChat" },
];

export const DEFAULT_MEETING_CONFIG = Object.freeze({
  enabled: false,
  disclosureMode: "confirm_and_badge",
  saveRawRecording: "upload_and_keep",
  billingPool: "openskydive",
  transcriptionEngine: "auto",
});

/** Approximate macOS major version from Darwin kernel major (Darwin 25 = macOS 26, Darwin 24 = macOS 15, Darwin 23 = macOS 14). */
export function detectMacOSMajor(darwinRelease = release()) {
  const major = Number(String(darwinRelease).split(".")[0]);
  if (!Number.isFinite(major)) return 14;
  if (major >= 25) return major + 1; // Darwin 25 -> macOS 26, Darwin 26 -> macOS 27
  return Math.max(14, major - 9); // Darwin 23 -> macOS 14, Darwin 24 -> macOS 15
}

/** Default policy: on-device Apple transcription on macOS 26+, Mars Voice on macOS 14-25. */
export function resolveTranscriptionEngine(requested = "auto", macosMajor = detectMacOSMajor()) {
  if (requested === "mars") return "mars";
  if (requested === "apple") return macosMajor >= 26 ? "apple" : "mars";
  return macosMajor >= 26 ? "apple" : "mars";
}

export function loadMeetingConfig(env = process.env) {
  const pick = (raw, allowed, fallback) => (allowed.includes(raw) ? raw : fallback);
  const envEnabled = env.OPENSKYDIVE_MEETINGS;
  return {
    enabled: envEnabled === "1" || envEnabled === "true" ? true : DEFAULT_MEETING_CONFIG.enabled,
    disclosureMode: pick(env.OPENSKYDIVE_MEETING_DISCLOSURE, DISCLOSURE_MODES, DEFAULT_MEETING_CONFIG.disclosureMode),
    saveRawRecording: pick(env.OPENSKYDIVE_MEETING_SAVE_RAW, RAW_RECORDING_POLICIES, DEFAULT_MEETING_CONFIG.saveRawRecording),
    billingPool: pick(env.OPENSKYDIVE_MEETING_BILLING, BILLING_POOLS, DEFAULT_MEETING_CONFIG.billingPool),
    transcriptionEngine: pick(env.OPENSKYDIVE_MEETING_ENGINE, TRANSCRIPTION_ENGINES, DEFAULT_MEETING_CONFIG.transcriptionEngine),
  };
}

export function patchMeetingConfig(current, patch = {}) {
  const next = { ...current };
  if (typeof patch.enabled === "boolean") next.enabled = patch.enabled;
  if (patch.disclosureMode !== undefined) {
    if (!DISCLOSURE_MODES.includes(patch.disclosureMode)) throw new Error(`invalid disclosureMode: ${patch.disclosureMode}`);
    next.disclosureMode = patch.disclosureMode;
  }
  if (patch.saveRawRecording !== undefined) {
    if (!RAW_RECORDING_POLICIES.includes(patch.saveRawRecording)) throw new Error(`invalid saveRawRecording: ${patch.saveRawRecording}`);
    next.saveRawRecording = patch.saveRawRecording;
  }
  if (patch.billingPool !== undefined) {
    if (!BILLING_POOLS.includes(patch.billingPool)) throw new Error(`invalid billingPool: ${patch.billingPool}`);
    next.billingPool = patch.billingPool;
  }
  if (patch.transcriptionEngine !== undefined) {
    if (!TRANSCRIPTION_ENGINES.includes(patch.transcriptionEngine)) throw new Error(`invalid transcriptionEngine: ${patch.transcriptionEngine}`);
    next.transcriptionEngine = patch.transcriptionEngine;
  }
  return next;
}
