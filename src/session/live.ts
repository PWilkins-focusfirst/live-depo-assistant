import type { AudioSource } from "../audio/types.js";
import type { SttAdapter } from "../stt/types.js";
import { TurnAssembler } from "../pipeline/turns.js";
import type { Roster } from "./roster.js";

/**
 * Wires one live deposition together: audio source -> STT adapter -> turn assembler.
 * The AI checkers subscribe to `assembler.bus`.
 */

export interface LiveSessionOptions {
  audio: AudioSource;
  stt: SttAdapter;
  roster: Roster;
  vocabulary?: string[];
  onError?: (err: Error) => void;
}

export class LiveSession {
  readonly assembler: TurnAssembler;
  private running = false;
  private ended?: Promise<void>;

  constructor(private o: LiveSessionOptions) {
    this.assembler = new TurnAssembler(o.roster);
  }

  /** Starts streaming. Resolves when audio is flowing; `finished` resolves when the source ends. */
  async start(): Promise<void> {
    if (this.running) throw new Error("Session already running");
    this.running = true;
    const { audio, stt, onError } = this.o;
    await stt.connect(
      {
        sampleRate: audio.format.sampleRate,
        channels: audio.format.channels,
        vocabulary: this.o.vocabulary ?? [],
        diarize: true,
      },
      {
        onFinal: (s) => this.assembler.onFinal(s),
        onUtteranceEnd: (t) => this.assembler.onUtteranceEnd(t),
        onError: (e) => onError?.(e),
      },
    );
    let resolveEnd!: () => void;
    this.ended = new Promise((r) => (resolveEnd = r));
    await audio.start(
      (chunk) => stt.sendAudio(chunk),
      (err) => {
        if (err) onError?.(err);
        resolveEnd();
      },
    );
  }

  /** Resolves when the audio source has ended (file replay) or after stop(). */
  get finished(): Promise<void> {
    return this.ended ?? Promise.resolve();
  }

  async stop(): Promise<void> {
    if (!this.running) return;
    this.running = false;
    await this.o.audio.stop();
    await this.o.stt.close();
    this.assembler.flush();
  }
}
