import type { AudioFormat } from "./types.js";

/**
 * Measures the sound arriving on each channel, for the level meters and the "no sound" warnings.
 * Nothing is stored: only the loudest sample since the last reading, and how long it has been silent.
 */

/**
 * Loudest 16-bit sample that still counts as silence (about -66 dB). A live microphone always
 * picks up more than this; a disconnected or misrouted virtual cable delivers zeros.
 */
export const SILENCE_PEAK = 16;

export interface ChannelReading {
  /** 0 to 1, on a decibel scale from -60 dB to full volume. */
  level: number;
  /** Seconds of audio since the last sound, or since the start if there has been none. */
  silentFor: number;
  /** Whether any sound has arrived on this channel since the start. */
  everHeard: boolean;
}

export class ChannelMeter {
  private peaks: number[];
  private silentFrames: number[];
  private heard: boolean[];

  constructor(private format: AudioFormat) {
    const zeros = () => new Array<number>(format.channels).fill(0);
    this.peaks = zeros();
    this.silentFrames = zeros();
    this.heard = new Array<boolean>(format.channels).fill(false);
  }

  /** Chunks must hold whole frames, as every AudioSource delivers. */
  push(chunk: Uint8Array): void {
    const { channels } = this.format;
    const dv = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    const frames = Math.floor(chunk.byteLength / (channels * 2));
    for (let c = 0; c < channels; c++) {
      let peak = 0;
      for (let i = 0; i < frames; i++) {
        const v = Math.abs(dv.getInt16((i * channels + c) * 2, true));
        if (v > peak) peak = v;
      }
      if (peak > this.peaks[c]!) this.peaks[c] = peak;
      if (peak > SILENCE_PEAK) {
        this.heard[c] = true;
        this.silentFrames[c] = 0;
      } else this.silentFrames[c]! += frames;
    }
  }

  /** Current reading per channel. Resets the peaks. */
  read(): ChannelReading[] {
    return this.peaks.map((peak, c) => {
      this.peaks[c] = 0;
      const db = peak > 0 ? 20 * Math.log10(peak / 32768) : -Infinity;
      return {
        level: Math.min(1, Math.max(0, 1 + db / 60)),
        silentFor: this.silentFrames[c]! / this.format.sampleRate,
        everHeard: this.heard[c]!,
      };
    });
  }
}
