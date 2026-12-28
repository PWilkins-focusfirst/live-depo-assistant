import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { AudioFormat, AudioSource } from "./types.js";

/**
 * Live capture through ffmpeg, which reads the OS audio devices on macOS, Windows and Linux
 * and hands us one clean 16 kHz, 16-bit stream.
 *
 * Remote depositions: two inputs merged into a stereo stream.
 *   channel 0 = the examiner's mic, channel 1 = the deposition platform's audio.
 * Capturing the platform's audio needs a loopback device:
 *   - Windows: "Stereo Mix" or a virtual cable device (dshow)
 *   - macOS:   a virtual loopback device such as BlackHole, set as the meeting app's output (avfoundation)
 *   - Linux:   the PulseAudio/PipeWire monitor source of the output device (pulse)
 * The UI's setup screen lists devices (listDevicesArgs) and lets the user pick both.
 */

export type Platform = "darwin" | "win32" | "linux";

export interface CaptureInput {
  /** What this input carries. Order of inputs = channel order. */
  role: "mic" | "remote";
  /**
   * Device name as the OS reports it, or kind "file" for tests and replays.
   * macOS avfoundation accepts a name or an index such as "1".
   */
  device: string;
  kind?: "device" | "file";
}

export interface FfmpegCaptureOptions {
  inputs: CaptureInput[];
  sampleRate?: number;
  platform?: Platform;
  ffmpegPath?: string;
  /** How long stop() lets ffmpeg finish by itself before ending it (ms). */
  stopTimeoutMs?: number;
  /** For tests: replace process spawning. */
  spawnFn?: (cmd: string, args: string[]) => ChildProcessWithoutNullStreams;
}

function inputArgs(inp: CaptureInput, platform: Platform): string[] {
  if (inp.kind === "file") return ["-i", inp.device];
  switch (platform) {
    case "darwin":
      return ["-f", "avfoundation", "-i", `:${inp.device}`];
    case "win32":
      return ["-f", "dshow", "-i", `audio=${inp.device}`];
    case "linux":
      return ["-f", "pulse", "-i", inp.device];
  }
}

export function buildFfmpegArgs(opts: FfmpegCaptureOptions): string[] {
  const platform = opts.platform ?? (process.platform as Platform);
  const rate = opts.sampleRate ?? 16000;
  if (opts.inputs.length < 1 || opts.inputs.length > 2) throw new Error("Capture needs one or two inputs");
  const args = ["-hide_banner", "-loglevel", "error", "-nostdin"];
  for (const inp of opts.inputs) args.push(...inputArgs(inp, platform));
  if (opts.inputs.length === 2) {
    // Downmix each input to mono, resample, then put them side by side as two channels.
    args.push(
      "-filter_complex",
      `[0:a]aresample=${rate},pan=mono|c0=c0[a0];[1:a]aresample=${rate},pan=mono|c0=c0[a1];[a0][a1]amerge=inputs=2[out]`,
      "-map",
      "[out]",
    );
  } else {
    args.push("-ac", "1");
  }
  args.push("-ar", String(rate), "-acodec", "pcm_s16le", "-f", "s16le", "pipe:1");
  return args;
}

/** Arguments that make ffmpeg print the available audio devices (for the setup screen). */
export function listDevicesArgs(platform: Platform): string[] {
  switch (platform) {
    case "darwin":
      return ["-hide_banner", "-f", "avfoundation", "-list_devices", "true", "-i", ""];
    case "win32":
      return ["-hide_banner", "-list_devices", "true", "-f", "dshow", "-i", "dummy"];
    case "linux":
      return ["-hide_banner", "-sources", "pulse"];
  }
}

export class FfmpegCaptureSource implements AudioSource {
  readonly format: AudioFormat;
  private proc?: ChildProcessWithoutNullStreams;
  private stopping = false;

  constructor(private opts: FfmpegCaptureOptions) {
    this.format = { sampleRate: opts.sampleRate ?? 16000, channels: opts.inputs.length };
    buildFfmpegArgs(opts); // validate early
  }

  /** Which channel carries the deposition platform's audio, if any. */
  get remoteChannel(): number | undefined {
    const i = this.opts.inputs.findIndex((x) => x.role === "remote");
    return i < 0 ? undefined : i;
  }

  async start(onChunk: (c: Uint8Array) => void, onEnd?: (err?: Error) => void): Promise<void> {
    const args = buildFfmpegArgs(this.opts);
    const sp = this.opts.spawnFn ?? ((c: string, a: string[]) => spawn(c, a, { stdio: ["pipe", "pipe", "pipe"] }));
    const proc = sp(this.opts.ffmpegPath ?? "ffmpeg", args);
    this.proc = proc;
    const frame = this.format.channels * 2;
    let carry = new Uint8Array(0);
    let stderr = "";
    proc.stdout.on("data", (d: Buffer) => {
      if (this.stopping) return; // nothing said after Stop is passed on
      // Only ever hand downstream whole sample frames.
      const buf = carry.length ? Buffer.concat([carry, d]) : d;
      const usable = buf.length - (buf.length % frame);
      if (usable > 0) onChunk(new Uint8Array(buf.buffer, buf.byteOffset, usable));
      carry = new Uint8Array(buf.subarray(usable));
    });
    proc.stderr.on("data", (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-2000);
    });
    await new Promise<void>((resolve, reject) => {
      let started = false;
      proc.on("spawn", () => {
        started = true;
        resolve();
      });
      proc.on("error", (err) => {
        const e = new Error(`Could not start audio capture (is ffmpeg installed?): ${err.message}`);
        if (!started) reject(e);
        else onEnd?.(e);
      });
      proc.on("close", (code) => {
        if (this.stopping || code === 0) onEnd?.();
        else onEnd?.(new Error(`Audio capture stopped unexpectedly (code ${code}): ${stderr.trim()}`));
      });
    });
  }

  async stop(): Promise<void> {
    this.stopping = true;
    const p = this.proc;
    if (!p || p.exitCode !== null || p.signalCode !== null) return;
    // ffmpeg 9.1 can hang on macOS when asked to quit
    // (https://code.ffmpeg.org/FFmpeg/FFmpeg/issues/26556). Never wait on it without a limit:
    // a stuck recorder would freeze Stop, and keep hold of the microphone.
    const exited = new Promise<void>((resolve) => p.once("exit", () => resolve()));
    const kill = setTimeout(() => p.kill("SIGKILL"), this.opts.stopTimeoutMs ?? 1000);
    const giveUp = new Promise<void>((resolve) => setTimeout(resolve, (this.opts.stopTimeoutMs ?? 1000) + 1000).unref());
    p.kill("SIGTERM");
    await Promise.race([exited, giveUp]);
    clearTimeout(kill);
  }
}
