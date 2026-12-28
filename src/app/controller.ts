import { ChannelMeter } from "../audio/meter.js";
import type { AudioSource } from "../audio/types.js";
import { LiveSession } from "../session/live.js";
import { Roster } from "../session/roster.js";
import type { SttAdapter } from "../stt/types.js";
import type { ChannelRole, Problem, ScreenEvent, SessionState, StartRequest } from "./protocol.js";

/**
 * Runs a live session for the transcript screen and reports what the screen should show.
 * It has no Electron in it, so replay tests drive exactly what the app runs.
 */

export interface ControllerOptions {
  createAudio(req: StartRequest): Promise<AudioSource>;
  createStt(): SttAdapter;
  emit(e: ScreenEvent): void;
  /** How often to report levels and check for silence (ms). */
  tickMs?: number;
  /** Warn when a side has produced no sound at all for this long after the start (seconds). */
  neverHeardSeconds?: number;
  /** Warn when a side that was working goes completely silent for this long (seconds). */
  wentSilentSeconds?: number;
  /** Warn when the recorder delivers nothing for this long (seconds). */
  noAudioSeconds?: number;
}

/** Passes audio through while showing it to the meter. */
function tap(source: AudioSource, onChunk: (c: Uint8Array) => void): AudioSource {
  return {
    format: source.format,
    start: (deliver, onEnd) =>
      source.start((c) => {
        onChunk(c);
        deliver(c);
      }, onEnd),
    stop: () => source.stop(),
  };
}

export class SessionController {
  private _state: SessionState = "idle";
  private session?: LiveSession;
  private ticker?: ReturnType<typeof setInterval>;
  private stopping?: Promise<void>;
  private nextLineId = 1;

  constructor(private o: ControllerOptions) {}

  get state(): SessionState {
    return this._state;
  }

  private setState(state: SessionState): void {
    this._state = state;
    this.o.emit({ type: "state", state });
  }

  async start(req: StartRequest): Promise<void> {
    if (this._state !== "idle") return;
    // Order of channels = order of inputs (see audio/ffmpeg.ts).
    const roles: ChannelRole[] = [];
    if (req.mic) roles.push("mic");
    if (req.remote) roles.push("remote");
    if (roles.length === 0) {
      this.o.emit({ type: "error", message: "Choose a microphone, a deposition audio source, or both." });
      return;
    }
    this.setState("starting");
    let session: LiveSession | undefined;
    try {
      const source = await this.o.createAudio(req);
      const meter = new ChannelMeter(source.format);
      let lastChunkAt = Date.now();
      const audio = tap(source, (c) => {
        lastChunkAt = Date.now();
        meter.push(c);
      });
      session = new LiveSession({
        audio,
        stt: this.o.createStt(),
        roster: new Roster([]),
        vocabulary: req.vocabulary,
        onError: (e) => this.o.emit({ type: "error", message: e.message }),
      });
      this.session = session;
      const bus = session.assembler.bus;
      const voice = (v?: number) => (v === undefined ? undefined : v + 1);
      bus.on("utterance", (u) => {
        const role = roles[u.channel ?? 0];
        if (!role) return;
        this.o.emit({
          type: "line",
          line: { id: this.nextLineId++, role, voice: voice(u.vendorSpeaker), text: u.text, start: u.start },
        });
      });
      bus.on("inProgress", (p) => {
        const role = roles[p.channel];
        if (!role) return;
        this.o.emit({ type: "live", line: { role, voice: voice(p.vendorSpeaker), text: p.text, start: p.start } });
      });
      await session.start();
      lastChunkAt = Date.now();
      this.setState("listening");
      this.ticker = setInterval(() => this.report(roles, meter, lastChunkAt), this.o.tickMs ?? 100);
      // The source ending by itself (recorder failure, lost connection, end of a replay) ends the session.
      // Only this session: a late ending must not stop the one started after it.
      const current = session;
      void session.finished.then(() => {
        if (this.session === current) return this.stop();
      });
    } catch (e) {
      this.o.emit({ type: "error", message: (e as Error).message });
      await session?.stop().catch(() => {});
      this.session = undefined;
      this.setState("idle");
    }
  }

  private report(roles: ChannelRole[], meter: ChannelMeter, lastChunkAt: number): void {
    const readings = meter.read();
    const levels: Partial<Record<ChannelRole, number>> = {};
    const problems: Problem[] = [];
    if (Date.now() - lastChunkAt > (this.o.noAudioSeconds ?? 5) * 1000) problems.push({ kind: "no-audio" });
    roles.forEach((role, i) => {
      const r = readings[i];
      if (!r) return;
      levels[role] = r.level;
      if (problems.some((p) => p.kind === "no-audio")) return;
      if (!r.everHeard && r.silentFor >= (this.o.neverHeardSeconds ?? 10)) problems.push({ kind: "never-heard", role });
      else if (r.everHeard && r.silentFor >= (this.o.wentSilentSeconds ?? 60))
        problems.push({ kind: "went-silent", role, seconds: Math.floor(r.silentFor) });
    });
    this.o.emit({ type: "status", levels, problems });
  }

  /** Stops listening. Resolves once the last words are on the screen. */
  stop(): Promise<void> {
    if (this._state !== "listening") return this.stopping ?? Promise.resolve();
    clearInterval(this.ticker);
    this.setState("stopping");
    this.stopping = (async () => {
      try {
        await this.session?.stop();
      } catch (e) {
        this.o.emit({ type: "error", message: (e as Error).message });
      }
      this.session = undefined;
      this.stopping = undefined;
      this.setState("idle");
    })();
    return this.stopping;
  }
}
