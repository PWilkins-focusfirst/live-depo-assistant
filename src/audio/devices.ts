import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { listDevicesArgs } from "./ffmpeg.js";

/**
 * Finds ffmpeg and the Mac's audio devices, for the screen and the `depo` command.
 */

/** Homebrew's install folders. Apps opened by double-click don't get Terminal's PATH, so look there directly. */
const HOMEBREW_FFMPEG = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"];

export function findFfmpeg(exists: (p: string) => boolean = existsSync): string {
  return HOMEBREW_FFMPEG.find(exists) ?? "ffmpeg";
}

export interface AudioDevice {
  index: number;
  name: string;
}

/** Reads the audio devices out of ffmpeg's avfoundation listing (which also lists cameras). */
export function parseMacAudioDevices(stderr: string): AudioDevice[] {
  const lines = stderr.split("\n");
  const start = lines.findIndex((l) => /audio devices/i.test(l));
  if (start < 0) return [];
  const out: AudioDevice[] = [];
  for (const l of lines.slice(start + 1)) {
    const m = l.match(/\[(\d+)\] (.+?)\s*$/);
    if (m) out.push({ index: Number(m[1]), name: m[2]! });
  }
  return out;
}

export function listMacAudioDevices(ffmpegPath = findFfmpeg()): AudioDevice[] {
  // ffmpeg prints the device list to stderr and exits non-zero; that is normal.
  const r = spawnSync(ffmpegPath, listDevicesArgs("darwin"), { encoding: "utf8", timeout: 10_000 });
  if (r.error) throw new Error("The audio recorder (ffmpeg) isn't installed. See step 1 of the setup guide.");
  return parseMacAudioDevices(r.stderr ?? "");
}

const LOOPBACK = /blackhole|loopback|soundflower/i;

/** Sensible first choices: the built-in mic, and the virtual cable that carries the deposition app. */
export function suggestDevices(devices: AudioDevice[]): { mic?: string; remote?: string } {
  const mics = devices.filter((d) => !LOOPBACK.test(d.name));
  return {
    mic: (mics.find((d) => /macbook|built-in/i.test(d.name)) ?? mics[0])?.name,
    remote: devices.find((d) => LOOPBACK.test(d.name))?.name,
  };
}
