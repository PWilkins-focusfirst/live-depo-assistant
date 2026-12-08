/**
 * Audio sources feed raw PCM to the STT adapter.
 * Format everywhere: signed 16-bit little-endian PCM, interleaved when stereo.
 * Remote depositions (built first) use two channels where possible:
 *   channel 0 = the examiner's own mic, channel 1 = the deposition platform's audio.
 * Keeping them apart makes speaker attribution far more reliable.
 */

export interface AudioFormat {
  sampleRate: number;
  channels: number;
}

export interface AudioSource {
  readonly format: AudioFormat;
  /** Begin delivering chunks. Resolves once capture has started. */
  start(onChunk: (chunk: Uint8Array) => void, onEnd?: (err?: Error) => void): Promise<void>;
  stop(): Promise<void>;
}

/** Bytes per millisecond for a 16-bit PCM format. */
export function bytesPerMs(f: AudioFormat): number {
  return (f.sampleRate * f.channels * 2) / 1000;
}
