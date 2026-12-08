import { describe, expect, it } from "vitest";
import { parseArgs } from "../src/cli/args.js";
import { formatUtterance } from "../src/cli/main.js";
import { Keychain, SERVICE, type Runner } from "../src/secrets/keychain.js";

describe("depo command arguments", () => {
  it("parses a live run with mic, platform audio and vocabulary", () => {
    expect(parseArgs(["live", "--mic", "0", "--remote", "BlackHole 2ch", "--vocab", "Marsh, Peterbilt ,"])).toEqual({
      cmd: "live",
      mic: "0",
      remote: "BlackHole 2ch",
      vocab: ["Marsh", "Peterbilt"],
    });
    expect(parseArgs(["live", "--remote=BlackHole 2ch"])).toMatchObject({ remote: "BlackHole 2ch" });
  });

  it("explains what is missing", () => {
    expect(() => parseArgs(["live"])).toThrow(/--mic/);
    expect(() => parseArgs(["live", "--mic"])).toThrow(/needs a value/);
    expect(() => parseArgs(["replay"])).toThrow(/wav/);
    expect(() => parseArgs(["frobnicate"])).toThrow(/Unknown/);
  });

  it("defaults to help", () => {
    expect(parseArgs([])).toEqual({ cmd: "help" });
  });
});

describe("terminal transcript lines", () => {
  it("labels by channel and voice", () => {
    const line = formatUtterance(
      { id: 1, kind: "other", text: "Objection, form.", start: 75.2, end: 76, channel: 1, vendorSpeaker: 2, examiningSide: "ours" },
      ["Your mic", "Deposition app"],
    );
    expect(line).toBe("[00:01:15] Deposition app · voice 3: Objection, form.");
  });
});

describe("Mac Keychain storage", () => {
  function fakeRunner(stored?: string) {
    const calls: { cmd: string; args: string[]; interactive: boolean }[] = [];
    const r: Runner = {
      run(cmd, args) {
        calls.push({ cmd, args, interactive: false });
        if (args[0] === "find-generic-password") return stored ? { status: 0, stdout: stored + "\n" } : { status: 44, stdout: "" };
        return { status: 0, stdout: "" };
      },
      async interactive(cmd, args) {
        calls.push({ cmd, args, interactive: true });
        return 0;
      },
    };
    return { r, calls };
  }

  it("reads a stored key and trims the newline", () => {
    const { r, calls } = fakeRunner("dg-abc");
    expect(new Keychain(r, "darwin").get("deepgram")).toBe("dg-abc");
    expect(calls[0]!.args).toEqual(["find-generic-password", "-s", SERVICE, "-a", "deepgram", "-w"]);
  });

  it("returns undefined when no key is saved", () => {
    expect(new Keychain(fakeRunner().r, "darwin").get("deepgram")).toBeUndefined();
  });

  it("stores via the hidden-input prompt, never with the key on the command line", async () => {
    const { r, calls } = fakeRunner();
    await new Keychain(r, "darwin").promptAndStore("deepgram");
    const c = calls[0]!;
    expect(c.interactive).toBe(true);
    expect(c.args[0]).toBe("add-generic-password");
    expect(c.args.at(-1)).toBe("-w"); // nothing after -w: security prompts for it
    expect(c.args).toContain("-U");
  });

  it("refuses on other platforms for now", () => {
    expect(() => new Keychain(fakeRunner().r, "win32").get("deepgram")).toThrow(/macOS only/);
  });
});
