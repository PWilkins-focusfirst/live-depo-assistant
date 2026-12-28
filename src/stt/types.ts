/**
 * Vendor-neutral speech-to-text adapter interface (SPEC §4.2).
 * Every STT vendor (Deepgram, AssemblyAI, a local model, the scripted
 * stand-in used in tests) implements SttAdapter. Nothing downstream may
 * depend on a vendor's own message format.
 */

/** One recognised word with timing in seconds from stream start. */
export interface SttWord {
  text: string;
  start: number;
  end: number;
  /** Vendor's diarized speaker index, if available. */
  speaker?: number;
  /** Audio channel index when capturing multichannel (e.g. 0 = local mic, 1 = remote feed). */
  channel?: number;
  confidence?: number;
}

/** A partial (interim) or final transcript segment. */
export interface SttSegment {
  words: SttWord[];
  text: string;
  isFinal: boolean;
  /** True when the vendor signals the speaker has finished a phrase (endpoint). */
  endOfSpeech: boolean;
  channel?: number;
}

export interface SttOptions {
  sampleRate: number;
  channels: number;
  /** Names, drugs, devices and terms from the case file to boost recognition. */
  vocabulary: string[];
  diarize: boolean;
  language?: string;
}

export interface SttHandlers {
  onPartial?: (seg: SttSegment) => void;
  onFinal: (seg: SttSegment) => void;
  /**
   * Vendor-detected end of an utterance after silence. `at` is seconds from stream start.
   * `channel` says which audio channel went quiet; undefined means all of them.
   */
  onUtteranceEnd?: (at: number, channel?: number) => void;
  onError?: (err: Error) => void;
  onClose?: () => void;
}

export interface SttAdapter {
  readonly name: string;
  connect(opts: SttOptions, handlers: SttHandlers): Promise<void>;
  /** 16-bit little-endian PCM, interleaved if multichannel. */
  sendAudio(chunk: Uint8Array): void;
  close(): Promise<void>;
}
