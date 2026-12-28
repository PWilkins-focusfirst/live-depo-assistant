#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { findFfmpeg, listMacAudioDevices } from "../audio/devices.js";
import { FfmpegCaptureSource, type CaptureInput } from "../audio/ffmpeg.js";
import { WavFileSource } from "../audio/wav.js";
import type { AudioSource } from "../audio/types.js";
import { Keychain } from "../secrets/keychain.js";
import { DeepgramAdapter } from "../stt/deepgram.js";
import { LiveSession } from "../session/live.js";
import { Roster } from "../session/roster.js";
import type { Utterance } from "../pipeline/events.js";
import { HELP, parseArgs } from "./args.js";

/** How an utterance is shown in the terminal during a try-out (no participants mapped yet). */
export function formatUtterance(u: Utterance, channelNames: string[]): string {
  const who = channelNames[u.channel ?? 0] ?? `Channel ${u.channel ?? 0}`;
  const spk = u.vendorSpeaker === undefined ? "" : ` · voice ${u.vendorSpeaker + 1}`;
  const t = new Date(u.start * 1000).toISOString().slice(11, 19);
  return `[${t}] ${who}${spk}: ${u.text}`;
}

async function runSession(audio: AudioSource, channelNames: string[], vocab: string[]): Promise<void> {
  const key = new Keychain().get("deepgram");
  if (!key) {
    console.error("No Deepgram key saved yet. Run:  npm run depo -- setup-keys");
    process.exitCode = 1;
    return;
  }
  const session = new LiveSession({
    audio,
    stt: new DeepgramAdapter({ apiKey: key }),
    roster: new Roster([]),
    vocabulary: vocab,
    onError: (e) => console.error(`! ${e.message}`),
  });
  session.assembler.bus.on("utterance", (u) => console.log(formatUtterance(u, channelNames)));
  const stop = async () => {
    console.log("\nStopping…");
    await session.stop();
    process.exit(0);
  };
  process.on("SIGINT", () => void stop());
  console.log("Listening. Press Control-C to stop.\n");
  await session.start();
  await session.finished;
  await session.stop();
}

async function main(): Promise<void> {
  let c;
  try {
    c = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error((e as Error).message + "\n\n" + HELP);
    process.exitCode = 1;
    return;
  }
  switch (c.cmd) {
    case "help":
      console.log(HELP);
      return;
    case "setup-keys": {
      const kc = new Keychain();
      console.log("Paste your Deepgram API key when asked (it will not show on screen), then press Return.");
      console.log("The Mac asks twice, to confirm.\n");
      await kc.promptAndStore("deepgram");
      console.log(kc.has("deepgram") ? "\nSaved in your Keychain." : "\nThe key was not saved. Please try again.");
      return;
    }
    case "devices": {
      console.log("Audio devices (use the number or the name in quotes):\n");
      for (const d of listMacAudioDevices()) console.log(`  ${d.index}  "${d.name}"`);
      return;
    }
    case "live": {
      const inputs: CaptureInput[] = [];
      const names: string[] = [];
      if (c.mic) {
        inputs.push({ role: "mic", device: c.mic });
        names.push("Your mic");
      }
      if (c.remote) {
        inputs.push({ role: "remote", device: c.remote });
        names.push("Deposition app");
      }
      await runSession(new FfmpegCaptureSource({ inputs, platform: "darwin", ffmpegPath: findFfmpeg() }), names, c.vocab);
      return;
    }
    case "replay": {
      const src = await WavFileSource.open(c.file, { realtime: true });
      const names = src.format.channels === 2 ? ["Your mic", "Deposition app"] : ["Recording"];
      await runSession(src, names, c.vocab);
      return;
    }
  }
}

const isEntry = (() => {
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1] ?? "");
  } catch {
    return false;
  }
})();

if (isEntry) {
  main().catch((e) => {
    console.error(`! ${(e as Error).message}`);
    process.exit(1);
  });
}
