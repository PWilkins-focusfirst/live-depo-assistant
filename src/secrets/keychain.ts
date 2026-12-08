import { spawn, spawnSync } from "node:child_process";

/**
 * API keys live in the macOS Keychain, never in files, env files, logs or the repo.
 * We use Apple's built-in `security` tool, so there is nothing extra to install.
 *
 * Storing a key: `security` prompts for it on the terminal, so the key is never
 * passed as a command-line argument (which other processes could see).
 */

export const SERVICE = "live-depo-assistant";
export type KeyName = "deepgram" | "anthropic";

export interface Runner {
  /** Run and capture stdout. */
  run(cmd: string, args: string[]): { status: number | null; stdout: string };
  /** Run attached to the user's terminal (for the hidden-input prompt). */
  interactive(cmd: string, args: string[]): Promise<number | null>;
}

export const systemRunner: Runner = {
  run(cmd, args) {
    const r = spawnSync(cmd, args, { encoding: "utf8" });
    return { status: r.status, stdout: r.stdout ?? "" };
  },
  interactive(cmd, args) {
    return new Promise((resolve, reject) => {
      const p = spawn(cmd, args, { stdio: "inherit" });
      p.on("error", reject);
      p.on("close", resolve);
    });
  },
};

export class Keychain {
  constructor(
    private runner: Runner = systemRunner,
    private platform: NodeJS.Platform = process.platform,
  ) {}

  private ensureMac(): void {
    if (this.platform !== "darwin") {
      throw new Error("Key storage currently supports macOS only. Windows support comes later.");
    }
  }

  /** Returns the stored key, or undefined if none. */
  get(name: KeyName): string | undefined {
    this.ensureMac();
    const r = this.runner.run("security", ["find-generic-password", "-s", SERVICE, "-a", name, "-w"]);
    if (r.status !== 0) return undefined;
    const v = r.stdout.replace(/\r?\n$/, "");
    return v || undefined;
  }

  has(name: KeyName): boolean {
    return this.get(name) !== undefined;
  }

  /**
   * Prompts on the terminal and stores (or replaces) the key.
   * `-w` as the last argument with no value makes `security` ask for it with hidden input.
   */
  async promptAndStore(name: KeyName): Promise<void> {
    this.ensureMac();
    const code = await this.runner.interactive("security", [
      "add-generic-password",
      "-U",
      "-s",
      SERVICE,
      "-a",
      name,
      "-l",
      `Live Deposition Assistant (${name})`,
      "-w",
    ]);
    if (code !== 0) throw new Error(`The ${name} key was not saved (the Keychain returned code ${code}).`);
  }

  remove(name: KeyName): boolean {
    this.ensureMac();
    return this.runner.run("security", ["delete-generic-password", "-s", SERVICE, "-a", name]).status === 0;
  }
}
