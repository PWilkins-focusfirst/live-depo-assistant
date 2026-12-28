import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findFfmpeg, parseMacAudioDevices, suggestDevices } from "../src/audio/devices.js";
import { ChannelMeter } from "../src/audio/meter.js";
import type { AudioSource } from "../src/audio/types.js";
import { SessionController, type ControllerOptions } from "../src/app/controller.js";
import type { Line, Problem, ScreenEvent } from "../src/app/protocol.js";
import { readSettings, writeSettings } from "../src/app/settings.js";
import { TurnAssembler } from "../src/pipeline/turns.js";
import { Roster } from "../src/session/roster.js";
import { ScriptedAdapter, type ScriptLine } from "../src/stt/scripted.js";
import type { SttAdapter, SttHandlers } from "../src/stt/types.js";

const RATE = 16000;

/** 100 ms of stereo audio at the given loudness per channel. */
function chunk(mic: number, remote: number): Uint8Array {
  const pcm = new Int16Array((RATE / 10) * 2);
  for (let i = 0; i < pcm.length; i += 2) {
    pcm[i] = i % 4 ? mic : -mic;
    pcm[i + 1] = i % 4 ? remote : -remote;
  }
  return new Uint8Array(pcm.buffer);
}

/** Audio the test pushes by hand. */
class HandFed implements AudioSource {
  readonly format = { sampleRate: RATE, channels: 2 };
  stopped = false;
  private deliver?: (c: Uint8Array) => void;
  end?: (e?: Error) => void;
  async start(onChunk: (c: Uint8Array) => void, onEnd?: (e?: Error) => void) {
    this.deliver = onChunk;
    this.end = onEnd;
  }
  async stop() {
    this.stopped = true;
  }
  play(seconds: number, mic = 3000, remote = 3000) {
    for (let i = 0; i < Math.round(seconds * 10); i++) this.deliver!(chunk(mic, remote));
  }
}

function rig(script: ScriptLine[], over: Partial<ControllerOptions> = {}) {
  const audio = new HandFed();
  const events: ScreenEvent[] = [];
  const c = new SessionController({
    createAudio: async () => audio,
    createStt: () => new ScriptedAdapter(script, { followAudio: true }),
    emit: (e) => events.push(e),
    tickMs: 5,
    ...over,
  });
  return {
    audio,
    c,
    events,
    lines: () => events.flatMap((e): Line[] => (e.type === "line" ? [e.line] : [])),
    errors: () => events.flatMap((e) => (e.type === "error" ? [e.message] : [])),
    states: () => events.flatMap((e) => (e.type === "state" ? [e.state] : [])),
    problems: async (): Promise<Problem[]> => {
      await new Promise((r) => setTimeout(r, 25));
      const last = events.filter((e) => e.type === "status").at(-1);
      return last?.type === "status" ? last.problems : [];
    },
  };
}

const BOTH = { mic: "Mic", remote: "BlackHole 2ch", vocabulary: [] };
const SCRIPT: ScriptLine[] = [
  { channel: 0, speaker: 0, start: 0, text: "You were driving the truck, correct?" },
  { channel: 1, speaker: 0, start: 3, text: "Yes." },
  { channel: 1, speaker: 1, start: 4, text: "Objection, form." },
];

describe("transcript screen, replayed audio", () => {
  it("shows words while they are spoken, then the finished line under the right side", async () => {
    const r = rig(SCRIPT);
    await r.c.start(BOTH);
    r.audio.play(1);
    expect(r.lines()).toEqual([]);
    expect(r.events.filter((e) => e.type === "live").at(-1)).toMatchObject({ line: { role: "mic", text: "You were" } });
    r.audio.play(8);
    expect(r.lines().map((l) => [l.role, l.voice, l.text])).toEqual([
      ["mic", 1, "You were driving the truck, correct?"],
      ["remote", 1, "Yes."],
      ["remote", 2, "Objection, form."],
    ]);
    // Nothing is left dangling as "still speaking".
    for (const role of ["mic", "remote"])
      expect(r.events.filter((e) => e.type === "live" && e.line.role === role).at(-1)).toMatchObject({ line: { text: "" } });
    await r.c.stop();
    expect(r.states()).toEqual(["starting", "listening", "stopping", "idle"]);
    expect(r.audio.stopped).toBe(true);
  });

  it("keeps the last words when stopped mid-sentence", async () => {
    const r = rig(SCRIPT);
    await r.c.start(BOTH);
    r.audio.play(1.5);
    await r.c.stop();
    expect(r.lines().map((l) => l.text)).toEqual(["You were driving the"]);
  });

  it("labels a deposition-only session as the deposition app", async () => {
    const r = rig([{ channel: 0, speaker: 0, start: 0, text: "Yes." }]);
    await r.c.start({ remote: "BlackHole 2ch", vocabulary: [] });
    r.audio.play(3);
    expect(r.lines()[0]?.role).toBe("remote");
    await r.c.stop();
  });

  it("can start again after stopping", async () => {
    const r = rig(SCRIPT);
    for (let i = 0; i < 2; i++) {
      await r.c.start(BOTH);
      r.audio.play(9);
      await r.c.stop();
    }
    expect(r.lines()).toHaveLength(6);
    expect(new Set(r.lines().map((l) => l.id)).size).toBe(6);
  });
});

describe("stop and start", () => {
  it("a late ending from the first recording does not stop the second", async () => {
    const sources: HandFed[] = [];
    const r = rig([], { createAudio: async () => (sources.push(new HandFed()), sources.at(-1)!) });
    await r.c.start(BOTH);
    await r.c.stop();
    await r.c.start(BOTH);
    sources[0]!.end!();
    await new Promise((x) => setTimeout(x, 20));
    expect(r.c.state).toBe("listening");
    await r.c.stop();
  });
});

describe("silent failures are reported", () => {
  it("warns when the deposition app has never made a sound (BlackHole misrouted)", async () => {
    const r = rig([]);
    await r.c.start(BOTH);
    r.audio.play(9, 3000, 1); // -91 dB: what the Dec 27 test recorded
    expect(await r.problems()).toEqual([]);
    r.audio.play(2, 3000, 1);
    expect(await r.problems()).toEqual([{ kind: "never-heard", role: "remote" }]);
    r.audio.play(0.1);
    expect(await r.problems()).toEqual([]);
    await r.c.stop();
  });

  it("warns when a working side goes completely silent, but not for an ordinary pause", async () => {
    const r = rig([]);
    await r.c.start(BOTH);
    r.audio.play(1);
    r.audio.play(55, 3000, 0);
    expect(await r.problems()).toEqual([]);
    r.audio.play(10, 3000, 0);
    expect(await r.problems()).toEqual([{ kind: "went-silent", role: "remote", seconds: 65 }]);
    await r.c.stop();
  });

  it("warns when the recorder stops delivering", async () => {
    const r = rig([], { noAudioSeconds: 0.01 });
    await r.c.start(BOTH);
    expect(await r.problems()).toEqual([{ kind: "no-audio" }]);
    await r.c.stop();
  });

  it("says so and stops when the transcription connection drops", async () => {
    let h!: SttHandlers;
    const stt: SttAdapter = { name: "fake", connect: async (_o, x) => void (h = x), sendAudio() {}, close: async () => {} };
    const r = rig([], { createStt: () => stt });
    await r.c.start(BOTH);
    h.onClose!();
    await expect.poll(() => r.c.state).toBe("idle");
    expect(r.errors()).toEqual(["The connection to the transcription service was lost."]);
    expect(r.audio.stopped).toBe(true);
  });

  it("returns to ready with a message when it cannot start", async () => {
    const r = rig([], { createStt: () => { throw new Error("No key"); } });
    await r.c.start(BOTH);
    expect(r.errors()).toEqual(["No key"]);
    expect(r.c.state).toBe("idle");
  });
});

describe("turn assembler with two channels", () => {
  it("does not let one side's pause cut the other side's sentence in half", () => {
    const asm = new TurnAssembler(new Roster([]));
    const got: string[] = [];
    asm.bus.on("utterance", (u) => got.push(`${u.channel}: ${u.text}`));
    const say = (channel: number, text: string, start: number, end: number) =>
      asm.onFinal({ words: [{ text, start, end, speaker: 0, channel }], text, isFinal: true, endOfSpeech: false, channel });
    say(1, "I was", 0, 2);
    say(0, "Mm-hmm.", 1, 1.5);
    asm.onUtteranceEnd(1.5, 0);
    say(1, "on the phone.", 2, 4);
    asm.onUtteranceEnd(4, 1);
    expect(got).toEqual(["0: Mm-hmm.", "1: I was on the phone."]);
  });
});

describe("devices and settings", () => {
  const LISTING = [
    "[AVFoundation indev @ 0x1] AVFoundation video devices:",
    "[AVFoundation indev @ 0x1] [0] FaceTime HD Camera",
    "[AVFoundation indev @ 0x1] AVFoundation audio devices:",
    "[AVFoundation indev @ 0x1] [0] BlackHole 2ch",
    "[AVFoundation indev @ 0x1] [1] MacBook Air Microphone",
    ': Input/output error',
  ].join("\n");

  it("lists audio devices without cameras, and suggests the mic and BlackHole", () => {
    const d = parseMacAudioDevices(LISTING);
    expect(d).toEqual([{ index: 0, name: "BlackHole 2ch" }, { index: 1, name: "MacBook Air Microphone" }]);
    expect(suggestDevices(d)).toEqual({ mic: "MacBook Air Microphone", remote: "BlackHole 2ch" });
  });

  it("finds Homebrew's ffmpeg, which a double-clicked app can't see on its PATH", () => {
    expect(findFfmpeg((p) => p === "/opt/homebrew/bin/ffmpeg")).toBe("/opt/homebrew/bin/ffmpeg");
    expect(findFfmpeg(() => false)).toBe("ffmpeg");
  });

  it("remembers device names and nothing else", () => {
    const f = join(mkdtempSync(join(tmpdir(), "depo-")), "settings.json");
    expect(readSettings(f)).toEqual({});
    writeSettings(f, { mic: "A", remote: "B", vocabulary: ["Marsh"] } as never);
    expect(JSON.parse(readFileSync(f, "utf8"))).toEqual({ mic: "A", remote: "B" });
  });

  it("measures the loudest sample per channel", () => {
    const m = new ChannelMeter({ sampleRate: RATE, channels: 2 });
    m.push(chunk(32767, 0));
    const [a, b] = m.read();
    expect(a!.level).toBeCloseTo(1, 2);
    expect(b!.level).toBe(0);
  });
});
