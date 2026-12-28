import type { AudioSource } from "../audio/types.js";
import { ScriptedAdapter, type ScriptLine } from "../stt/scripted.js";
import type { ControllerOptions } from "./controller.js";

/**
 * `npm run app:demo`: the real screen with invented testimony and synthetic sound.
 * No microphone, key or network. For development only; the installed app can't open it.
 */

const SCRIPT: ScriptLine[] = [
  { channel: 0, speaker: 0, start: 0.8, text: "Mr. Marsh, you were driving the truck on March 3rd, correct?" },
  { channel: 1, speaker: 0, start: 5.2, text: "Yes." },
  { channel: 0, speaker: 0, start: 6.6, text: "And you had your phone in your hand when you entered the intersection?" },
  { channel: 1, speaker: 1, start: 11.4, text: "Objection, form." },
  { channel: 1, speaker: 0, start: 12.8, text: "No. My phone was in the cup holder. I never touched it." },
  { channel: 0, speaker: 0, start: 18, text: "Did you send a text message at 2:14 that afternoon?" },
  { channel: 1, speaker: 0, start: 22.4, text: "I don't recall. I would have to look at the records to tell you that." },
];

const RATE = 16000;
const CHUNK_MS = 100;

class DemoAudio implements AudioSource {
  readonly format = { sampleRate: RATE, channels: 2 };
  private timer?: ReturnType<typeof setInterval>;
  private t = 0;

  async start(onChunk: (c: Uint8Array) => void): Promise<void> {
    this.timer = setInterval(() => {
      const frames = (RATE * CHUNK_MS) / 1000;
      const pcm = new Int16Array(frames * 2);
      for (const ch of [0, 1]) {
        const speaking = SCRIPT.some(
          (l) => l.channel === ch && this.t >= l.start && this.t < l.start + l.text.split(" ").length * 0.35,
        );
        const loudness = speaking ? 3000 + Math.random() * 9000 : 40;
        for (let i = 0; i < frames; i++) pcm[i * 2 + ch] = (Math.random() * 2 - 1) * loudness;
      }
      this.t += CHUNK_MS / 1000;
      onChunk(new Uint8Array(pcm.buffer));
    }, CHUNK_MS);
  }

  async stop(): Promise<void> {
    clearInterval(this.timer);
  }
}

export function demoSources(): Pick<ControllerOptions, "createAudio" | "createStt"> {
  return {
    createAudio: async () => new DemoAudio(),
    createStt: () => new ScriptedAdapter(SCRIPT, { followAudio: true }),
  };
}
