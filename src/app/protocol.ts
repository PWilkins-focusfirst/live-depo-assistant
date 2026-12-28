/** Messages between the app's main process and the transcript screen. Types only. */

export type ChannelRole = "mic" | "remote";
export type SessionState = "idle" | "starting" | "listening" | "stopping";

export interface Line {
  id: number;
  role: ChannelRole;
  /** Voice number within the channel, from 1. */
  voice?: number;
  text: string;
  /** Seconds from the start of the session. */
  start: number;
}

/** Words still being spoken. Empty text means nobody is speaking on that side. */
export type LiveLine = Omit<Line, "id">;

export type Problem =
  /** Nothing at all has come from this side since the start. */
  | { kind: "never-heard"; role: ChannelRole }
  /** This side was working and has gone completely silent. */
  | { kind: "went-silent"; role: ChannelRole; seconds: number }
  /** The recorder has stopped delivering audio. */
  | { kind: "no-audio" };

export type ScreenEvent =
  | { type: "state"; state: SessionState }
  | { type: "line"; line: Line }
  | { type: "live"; line: LiveLine }
  | { type: "status"; levels: Partial<Record<ChannelRole, number>>; problems: Problem[] }
  | { type: "error"; message: string; micSettings?: boolean };

export interface Setup {
  devices: string[];
  mic?: string;
  remote?: string;
  /** Something that must be fixed before starting. */
  blocker?: string;
}

export interface StartRequest {
  /** Device names. Leave one out to listen to only the other side. */
  mic?: string;
  remote?: string;
  vocabulary: string[];
}

/** What the screen can ask for (exposed as `window.depo` by preload.cts). */
export interface DepoApi {
  setup(): Promise<Setup>;
  start(req: StartRequest): Promise<void>;
  stop(): Promise<void>;
  openMicSettings(): Promise<void>;
  onEvent(fn: (e: ScreenEvent) => void): void;
}
