import type { SttAdapter, SttHandlers, SttOptions, SttSegment } from "./types.js";

/**
 * Stand-in STT adapter for replay tests and offline development.
 * It ignores audio and emits a scripted, speaker-labelled transcript, exactly as a
 * live vendor would deliver finals plus end-of-utterance signals. No key, no network.
 */

export interface ScriptLine {
  /** Diarized speaker index as a vendor would report it. */
  speaker: number;
  text: string;
  /** Start time in seconds. */
  start: number;
  /** Optional channel (0 = local mic, 1 = remote feed). */
  channel?: number;
}

const SECONDS_PER_WORD = 0.35;

export function scriptToSegments(lines: ScriptLine[]): { seg: SttSegment; utteranceEndAt: number }[] {
  return lines.map((l) => {
    const tokens = l.text.split(/\s+/).filter(Boolean);
    const words = tokens.map((t, i) => ({
      text: t,
      start: +(l.start + i * SECONDS_PER_WORD).toFixed(2),
      end: +(l.start + (i + 1) * SECONDS_PER_WORD).toFixed(2),
      speaker: l.speaker,
      channel: l.channel,
      confidence: 0.99,
    }));
    const last = words[words.length - 1];
    return {
      seg: { words, text: l.text, isFinal: true, endOfSpeech: true, channel: l.channel },
      utteranceEndAt: last ? last.end : l.start,
    };
  });
}

export class ScriptedAdapter implements SttAdapter {
  readonly name = "scripted";
  private handlers?: SttHandlers;

  constructor(private lines: ScriptLine[]) {}

  async connect(_opts: SttOptions, h: SttHandlers): Promise<void> {
    this.handlers = h;
  }

  sendAudio(_chunk: Uint8Array): void {
    /* audio ignored */
  }

  /** Emit the whole script synchronously, in order. */
  play(): void {
    const h = this.handlers;
    if (!h) throw new Error("connect() first");
    for (const { seg, utteranceEndAt } of scriptToSegments(this.lines)) {
      h.onFinal(seg);
      h.onUtteranceEnd?.(utteranceEndAt);
    }
  }

  async close(): Promise<void> {
    this.handlers?.onClose?.();
  }
}
