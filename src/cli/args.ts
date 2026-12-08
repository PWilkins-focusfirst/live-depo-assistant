/** Tiny argument parser for the `depo` command. No dependencies. */

export type Command =
  | { cmd: "help" }
  | { cmd: "setup-keys" }
  | { cmd: "devices" }
  | { cmd: "live"; mic?: string; remote?: string; vocab: string[] }
  | { cmd: "replay"; file: string; vocab: string[] };

export function parseArgs(argv: string[]): Command {
  const [cmd, ...rest] = argv;
  const flags: Record<string, string> = {};
  const positional: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a.startsWith("--")) {
      const [k, inline] = a.slice(2).split("=", 2) as [string, string | undefined];
      const v = inline ?? rest[i + 1];
      if (v === undefined || (inline === undefined && v.startsWith("--"))) throw new Error(`--${k} needs a value`);
      flags[k] = v;
      if (inline === undefined) i++;
    } else positional.push(a);
  }
  const vocab = (flags.vocab ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  switch (cmd) {
    case undefined:
    case "help":
    case "--help":
      return { cmd: "help" };
    case "setup-keys":
      return { cmd: "setup-keys" };
    case "devices":
      return { cmd: "devices" };
    case "live":
      if (!flags.mic && !flags.remote) throw new Error("live needs --mic and/or --remote (run `devices` to see names)");
      return { cmd: "live", mic: flags.mic, remote: flags.remote, vocab };
    case "replay":
      if (!positional[0]) throw new Error("replay needs a .wav file");
      return { cmd: "replay", file: positional[0], vocab };
    default:
      throw new Error(`Unknown command: ${cmd}`);
  }
}

export const HELP = `Live Deposition Assistant: try it on your Mac

  npm run depo -- setup-keys                 Save your Deepgram key in the Mac Keychain
  npm run depo -- devices                    List microphones and audio devices
  npm run depo -- live --mic 0 --remote "BlackHole 2ch" [--vocab "Marsh,Peterbilt"]
                                             Transcribe live: your mic + the deposition app's audio
  npm run depo -- replay recording.wav       Replay a WAV recording as if it were live

Press Control-C to stop a live session.`;
