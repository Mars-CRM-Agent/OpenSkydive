// Meeting session manager for T2 two-track live transcription.
// Structurally isolated from RunManager / Listener / RealtimeBrain: never receives a reference
// to `runs`, so meeting audio and transcripts can NEVER trigger an agent dispatch.
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { KNOWN_MEETING_APPS, loadMeetingConfig, patchMeetingConfig, resolveTranscriptionEngine } from "./config.js";
import { MeetingRecorder } from "./recorder.js";

const VALID_TRACKS = new Set(["me", "remote"]);

export class MeetingManager {
  constructor({ dir, log = () => {}, env = process.env } = {}) {
    this.dir = dir;
    this.log = log;
    this.config = loadMeetingConfig(env);
    this.sessions = new Map();
  }

  getConfig() {
    return {
      ...this.config,
      resolvedEngine: resolveTranscriptionEngine(this.config.transcriptionEngine),
      knownApps: KNOWN_MEETING_APPS,
    };
  }

  updateConfig(patch) {
    this.config = patchMeetingConfig(this.config, patch);
    return this.getConfig();
  }

  start({ appBundleId = "", appName = "", engine, macosMajor } = {}) {
    const id = `mtg_${randomUUID().slice(0, 12)}`;
    const startedAt = new Date().toISOString();
    const resolvedEngine = resolveTranscriptionEngine(engine ?? this.config.transcriptionEngine, macosMajor);
    const sessionDir = join(this.dir, id);
    const recorder = this.config.saveRawRecording === "transcript_only" ? null : new MeetingRecorder(sessionDir);
    recorder?.logEvent({ type: "meta", sessionId: id, appBundleId, appName, engine: resolvedEngine, config: this.config });

    const session = {
      id,
      status: "active",
      startedAt,
      endedAt: null,
      appBundleId,
      appName,
      engine: resolvedEngine,
      config: { ...this.config },
      dir: sessionDir,
      recorder,
      transcript: [],
      partials: { me: "", remote: "" },
      tracks: {
        me: { segments: 0, finalSegments: 0, bytes: 0, gaps: 0, firstWordsMs: null, bursts: 0 },
        remote: { segments: 0, finalSegments: 0, bytes: 0, gaps: 0, firstWordsMs: null, bursts: 0 },
      },
      subscribers: new Set(),
      wavs: null,
    };
    this.sessions.set(id, session);
    this.log(`meeting: started ${id} (app=${appBundleId || "none"}, engine=${resolvedEngine})`);
    return this.snapshot(session);
  }

  require(id) {
    const s = this.sessions.get(id);
    if (!s) throw new Error(`meeting session not found: ${id}`);
    return s;
  }

  appendTranscript(id, { track, text, isFinal = false, segment = 0, endpoint = false, latencyMs = null } = {}) {
    if (!VALID_TRACKS.has(track)) throw new Error(`invalid track: ${track}`);
    const s = this.require(id);
    const clean = String(text ?? "").trim();
    if (!clean) return null;
    const now = new Date().toISOString();
    const stat = s.tracks[track];
    stat.segments += 1;
    if (stat.firstWordsMs === null && latencyMs !== null) stat.firstWordsMs = latencyMs;
    const entry = { track, speaker: track, text: clean, isFinal: Boolean(isFinal), segment, endpoint: Boolean(endpoint), ts: now };
    if (entry.isFinal) {
      stat.finalSegments += 1;
      s.partials[track] = "";
      s.transcript.push(entry);
      s.recorder?.logEvent({ type: "transcript", ...entry });
    } else {
      s.partials[track] = clean;
    }
    this.broadcast(s, { type: "transcript", sessionId: id, ...entry });
    return entry;
  }

  recordFloat32(id, track, samples) {
    if (!VALID_TRACKS.has(track)) return;
    const s = this.sessions.get(id);
    if (!s || s.status !== "active" || !s.recorder) return;
    s.recorder.appendFloat32(track, samples);
    s.tracks[track].bytes = s.recorder.bytes[track];
  }

  fillGap(id, track, gapMs) {
    if (!VALID_TRACKS.has(track)) return 0;
    const s = this.require(id);
    if (!s.recorder) return 0;
    const frames = s.recorder.fillGap(track, gapMs);
    s.tracks[track].bytes = s.recorder.bytes[track];
    s.tracks[track].gaps = s.recorder.gaps[track];
    return frames;
  }

  noteBurst(id, track) {
    const s = this.sessions.get(id);
    if (s && VALID_TRACKS.has(track)) s.tracks[track].bursts += 1;
  }

  stop(id) {
    const s = this.require(id);
    if (s.status === "ended") return this.snapshot(s);
    s.status = "ended";
    s.endedAt = new Date().toISOString();
    if (s.recorder) {
      const recovered = s.recorder.finalize();
      s.wavs = { me: recovered.me, remote: recovered.remote };
    }
    this.broadcast(s, { type: "ended", sessionId: id, endedAt: s.endedAt });
    for (const res of s.subscribers) res.end();
    s.subscribers.clear();
    this.log(`meeting: stopped ${id} (me=${s.tracks.me.finalSegments}, remote=${s.tracks.remote.finalSegments})`);
    return this.snapshot(s);
  }

  recover(id) {
    const dir = this.sessions.get(id)?.dir ?? join(this.dir, id);
    return MeetingRecorder.recover(dir);
  }

  subscribe(id, res) {
    const s = this.require(id);
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    res.write(`data: ${JSON.stringify({ type: "ready", sessionId: id, status: s.status })}\n\n`);
    s.subscribers.add(res);
    res.on("close", () => s.subscribers.delete(res));
  }

  broadcast(session, payload) {
    const line = `data: ${JSON.stringify(payload)}\n\n`;
    for (const res of session.subscribers) res.write(line);
  }

  list() {
    return [...this.sessions.values()].map((s) => this.snapshot(s));
  }

  get(id) {
    return this.snapshot(this.require(id));
  }

  snapshot(s) {
    return {
      id: s.id,
      status: s.status,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      appBundleId: s.appBundleId,
      appName: s.appName,
      engine: s.engine,
      config: s.config,
      dir: s.dir,
      tracks: s.tracks,
      partials: s.partials,
      transcript: s.transcript,
      wavs: s.wavs,
    };
  }
}
