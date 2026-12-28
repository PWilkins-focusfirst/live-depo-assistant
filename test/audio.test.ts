import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildFfmpegArgs, FfmpegCaptureSource, listDevicesArgs } from "../src/audio/ffmpeg.js";
import { parseWav, WavFileSource } from "../src/audio/wav.js";
import { buildDeepgramUrl } from "../src/stt/deepgram.js";
import { LiveSession } from "../src/session/live.js";
import { Roster } from "../src/session/roster.js";
import type { SttAdapter, SttHandlers, SttOptions } from "../src/stt/types.js";

function hasFfmpeg(): boolean {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** Builds a 16-bit PCM WAV in memory (silence with a ramp, so bytes are not all zero). */
function makeWav(seconds: number, sampleRate = 16000, channels = 1): Uint8Array {
  const n = Math.round(seconds * sampleRate) * channels;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * channels * 2, 28);
  buf.writeUInt16LE(channels * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE((i % 200) - 100, 44 + i * 2);
  return new Uint8Array(buf);
}

describe("ffmpeg capture arguments", () => {
  const two = [
    { role: "mic" as const, device: "MacBook Pro Microphone" },
    { role: "remote" as const, device: "BlackHole 2ch" },
  ];

  it("merges mic and platform audio into two 16 kHz channels on macOS", () => {
    const a = buildFfmpegArgs({ inputs: two, platform: "darwin" });
    expect(a).toContain(":MacBook Pro Microphone");
    expect(a).toContain(":BlackHole 2ch");
    expect(a.join(" ")).toContain("amerge=inputs=2");
    expect(a.slice(-7)).toEqual(["-ar", "16000", "-acodec", "pcm_s16le", "-f", "s16le", "pipe:1"]);
  });

  it("uses dshow on Windows and pulse on Linux", () => {
    expect(buildFfmpegArgs({ inputs: two, platform: "win32" })).toContain("audio=BlackHole 2ch");
    const l = buildFfmpegArgs({ inputs: [{ role: "remote", device: "alsa_output.monitor" }], platform: "linux" });
    expect(l).toEqual(expect.arrayContaining(["-f", "pulse", "alsa_output.monitor", "-ac", "1"]));
  });

  it("rejects zero or three inputs", () => {
    expect(() => buildFfmpegArgs({ inputs: [], platform: "linux" })).toThrow();
    expect(() => buildFfmpegArgs({ inputs: [...two, ...two].slice(0, 3), platform: "linux" })).toThrow();
  });

  it("has a device-listing command per platform", () => {
    for (const p of ["darwin", "win32", "linux"] as const) expect(listDevicesArgs(p).length).toBeGreaterThan(1);
  });

  it("knows which channel carries the deposition platform", () => {
    expect(new FfmpegCaptureSource({ inputs: two, platform: "darwin" }).remoteChannel).toBe(1);
  });

  it("asks Deepgram for per-channel transcription when capture is stereo", () => {
    const u = new URL(buildDeepgramUrl({ sampleRate: 16000, channels: 2, vocabulary: [], diarize: true }, {}));
    expect(u.searchParams.get("multichannel")).toBe("true");
    expect(u.searchParams.get("channels")).toBe("2");
  });
});

describe.skipIf(!hasFfmpeg())("ffmpeg capture, real process", () => {
  it("captures two inputs as interleaved stereo PCM, whole frames only", async () => {
    const dir = mkdtempSync(join(tmpdir(), "depo-audio-"));
    const mic = join(dir, "mic.wav");
    const remote = join(dir, "remote.wav");
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1:sample_rate=48000", mic]);
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=880:duration=1:sample_rate=44100", "-ac", "2", remote]);

    const src = new FfmpegCaptureSource({
      inputs: [
        { role: "mic", device: mic, kind: "file" },
        { role: "remote", device: remote, kind: "file" },
      ],
    });
    let bytes = 0;
    let oddChunk = false;
    await new Promise<void>((resolve, reject) => {
      void src
        .start(
          (c) => {
            bytes += c.byteLength;
            if (c.byteLength % 4 !== 0) oddChunk = true;
          },
          (err) => (err ? reject(err) : resolve()),
        )
        .catch(reject);
    });
    expect(src.format).toEqual({ sampleRate: 16000, channels: 2 });
    // 1 s x 16000 samples x 2 channels x 2 bytes = 64000, allow resampler edge slack
    expect(bytes).toBeGreaterThan(62000);
    expect(bytes).toBeLessThan(66000);
    expect(oddChunk).toBe(false);
  });
});

describe("stopping the recorder", () => {
  it("ends a recorder that ignores the request to quit, so Stop can't freeze", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "depo-stuck-")), "ffmpeg");
    writeFileSync(path, "#!/bin/bash\ntrap '' TERM\nwhile :; do head -c 6400 /dev/zero; sleep 0.05; done\n", { mode: 0o755 });
    const src = new FfmpegCaptureSource({
      inputs: [{ role: "mic", device: "x" }],
      platform: "darwin",
      ffmpegPath: path,
      stopTimeoutMs: 100,
    });
    let chunks = 0;
    let ended!: (e?: Error) => void;
    const end = new Promise<Error | undefined>((r) => (ended = r));
    await src.start(() => chunks++, ended);
    await expect.poll(() => chunks).toBeGreaterThan(0);
    const t = Date.now();
    await src.stop();
    expect(Date.now() - t).toBeLessThan(1000);
    expect(await end).toBeUndefined(); // and it isn't reported as a failure
    const after = chunks;
    await new Promise((r) => setTimeout(r, 150));
    expect(chunks).toBe(after);
  });
});

describe("WAV replay source", () => {
  it("parses format and delivers the whole file in 100 ms chunks", async () => {
    const wav = makeWav(1.05);
    expect(parseWav(wav)).toMatchObject({ sampleRate: 16000, channels: 1, dataOffset: 44 });
    const src = WavFileSource.fromBuffer(wav);
    const sizes: number[] = [];
    await src.start((c) => sizes.push(c.byteLength));
    expect(sizes).toHaveLength(11);
    expect(sizes[0]).toBe(3200);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(16800 * 2);
  });

  it("rejects files that are not 16-bit PCM WAV", () => {
    expect(() => parseWav(new Uint8Array(20))).toThrow(/Not a WAV/);
  });
});

describe("LiveSession", () => {
  it("streams every byte of audio to the STT adapter with the source's format", async () => {
    const wav = makeWav(0.5, 16000, 2);
    const got: { opts?: SttOptions; bytes: number; closed: boolean } = { bytes: 0, closed: false };
    const fake: SttAdapter = {
      name: "fake",
      async connect(o: SttOptions, _h: SttHandlers) {
        got.opts = o;
      },
      sendAudio: (c) => (got.bytes += c.byteLength),
      async close() {
        got.closed = true;
      },
    };
    const roster = new Roster([{ id: "w", name: "Witness", role: "witness", side: "neutral" }]);
    const s = new LiveSession({ audio: WavFileSource.fromBuffer(wav), stt: fake, roster, vocabulary: ["Marsh"] });
    await s.start();
    await s.finished;
    await s.stop();
    expect(got.opts).toMatchObject({ sampleRate: 16000, channels: 2, diarize: true, vocabulary: ["Marsh"] });
    expect(got.bytes).toBe(wav.byteLength - 44);
    expect(got.closed).toBe(true);
  });
});

