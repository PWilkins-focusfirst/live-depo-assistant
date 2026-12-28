import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Remembers the chosen audio devices between sessions. Never holds keys, names from a case, or testimony. */
export interface Settings {
  mic?: string;
  remote?: string;
}

export function readSettings(path: string): Settings {
  try {
    const { mic, remote } = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    return {
      mic: typeof mic === "string" ? mic : undefined,
      remote: typeof remote === "string" ? remote : undefined,
    };
  } catch {
    return {};
  }
}

export function writeSettings(path: string, s: Settings): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ mic: s.mic, remote: s.remote }, null, 2));
}
