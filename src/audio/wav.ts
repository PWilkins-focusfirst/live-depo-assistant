import { readFile } from "node:fs/promises";
import { bytesPerMs, type AudioFormat, type AudioSource } from "./types.js";

/**
 * Replays a 16-bit PCM WAV file as if it were live audio.
 * Used for replay tests and for tuning alerts on past depositions, never with a live witness.
 */

export interface WavInfo extends AudioFormat {
  dataOffset: number;
  dataLength: number;
}

export function parseWav(buf: Uint8Array): WavInfo {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const tag = (o: number) => String.fromCharCode(buf[o]!, buf[o + 1]!, buf[o + 2]!, buf[o + 3]!);
  if (buf.byteLength < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("Not a WAV file");
  let off = 12;
  let fmt: { sampleRate: number; channels: number; bits: number; audioFormat: number } | undefined;
  while (off + 8 <= buf.byteLength) {
    const id = tag(off);
    const size = dv.getUint32(off + 4, true);
    const body = off + 8;
    if (id === "fmt ") {
      fmt = {
        audioFormat: dv.getUint16(body, true),
        channels: dv.getUint16(body + 2, true),
        sampleRate: dv.getUint32(body + 4, true),
        bits: dv.getUint16(body + 14, true),
      };
    } else if (id === "data") {
      if (!fmt) throw new Error("WAV data chunk before fmt chunk");
      if (fmt.audioFormat !== 1 || fmt.bits !== 16) throw new Error("WAV must be 16-bit PCM");
      return {
        sampleRate: fmt.sampleRate,
        channels: fmt.channels,
        dataOffset: body,
        dataLength: Math.min(size, buf.byteLength - body),
      };
    }
    off = body + size + (size % 2);
  }
  throw new Error("WAV has no data chunk");
}

export interface WavSourceOptions {
  /** Chunk length in ms (default 100). */
  chunkMs?: number;
  /** Pace chunks in real time (default false: as fast as possible, for tests). */
  realtime?: boolean;
}

export class WavFileSource implements AudioSource {
  private stopped = false;
  private constructor(
    private data: Uint8Array,
    readonly format: AudioFormat,
    private opts: WavSourceOptions,
  ) {}

  static async open(path: string, opts: WavSourceOptions = {}): Promise<WavFileSource> {
    return WavFileSource.fromBuffer(new Uint8Array(await readFile(path)), opts);
  }

  static fromBuffer(buf: Uint8Array, opts: WavSourceOptions = {}): WavFileSource {
    const info = parseWav(buf);
    const data = buf.subarray(info.dataOffset, info.dataOffset + info.dataLength);
    return new WavFileSource(data, { sampleRate: info.sampleRate, channels: info.channels }, opts);
  }

  async start(onChunk: (c: Uint8Array) => void, onEnd?: (err?: Error) => void): Promise<void> {
    const ms = this.opts.chunkMs ?? 100;
    const frame = this.format.channels * 2;
    const size = Math.max(frame, Math.floor((bytesPerMs(this.format) * ms) / frame) * frame);
    const run = async () => {
      for (let o = 0; o < this.data.byteLength && !this.stopped; o += size) {
        onChunk(this.data.subarray(o, Math.min(o + size, this.data.byteLength)));
        if (this.opts.realtime) await new Promise((r) => setTimeout(r, ms));
      }
      onEnd?.();
    };
    if (this.opts.realtime) void run();
    else await run();
  }

  async stop(): Promise<void> {
    this.stopped = true;
  }
}
