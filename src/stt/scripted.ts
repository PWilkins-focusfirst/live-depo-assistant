import type { SttAdapter, SttHandlers, SttOptions, SttSegment } from "./types.js";

/**
 * Stand-in STT adapter for replay tests and offline development.
 * It ignores audio and emits a scripted, speaker-labelled transcript, exactly as a
 * live vendor would deliver finals plus end-of-utterance signals. No key, no network.
 *
 * With `followAudio`, the script is timed by the audio it is sent: interims word by word,
 * then the final, then the end-of-utterance signal after a second of silence. Closing
 * early returns the words already spoken, as a real vendor does.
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

function partOf(seg: SttSegment, words: number, isFinal: boolean): SttSegment {
  const said = seg.words.slice(0, words);
  return { ...seg, words: said, text: said.map((w) => w.text).join(" "), isFinal, endOfSpeech: false };
}

export class ScriptedAdapter implements SttAdapter {
  readonly name = "scripted";
  private handlers?: SttHandlers;

  private bytesPerSecond = 0;
  private bytes = 0;
  private live: { seg: SttSegment; said: number; ended: boolean }[] = [];

  constructor(
    private lines: ScriptLine[],
    private opts: { followAudio?: boolean } = {},
  ) {}

  async connect(opts: SttOptions, h: SttHandlers): Promise<void> {
    this.handlers = h;
    this.bytesPerSecond = opts.sampleRate * opts.channels * 2;
    if (this.opts.followAudio) this.live = scriptToSegments(this.lines).map(({ seg }) => ({ seg, said: 0, ended: false }));
  }

  sendAudio(chunk: Uint8Array): void {
    if (!this.opts.followAudio) return;
    this.bytes += chunk.byteLength;
    const now = this.bytes / this.bytesPerSecond;
    for (const l of this.live) {
      const { words, channel } = l.seg;
      const said = words.filter((w) => w.end <= now).length;
      if (said > l.said) {
        l.said = said;
        if (said === words.length) this.handlers?.onFinal(l.seg);
        else this.handlers?.onPartial?.(partOf(l.seg, said, false));
      }
      const end = words[words.length - 1]!.end;
      if (!l.ended && now >= end + 1) {
        l.ended = true;
        this.handlers?.onUtteranceEnd?.(end, channel);
      }
    }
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
    for (const l of this.live) {
      if (l.said > 0 && l.said < l.seg.words.length) this.handlers?.onFinal(partOf(l.seg, l.said, true));
    }
    this.live = [];
    this.handlers?.onClose?.();
  }
}
