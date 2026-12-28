import { app, BrowserWindow, dialog, ipcMain, powerSaveBlocker, shell, systemPreferences } from "electron";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { findFfmpeg, listMacAudioDevices, suggestDevices } from "../audio/devices.js";
import { FfmpegCaptureSource, type CaptureInput } from "../audio/ffmpeg.js";
import type { AudioSource } from "../audio/types.js";
import { Keychain } from "../secrets/keychain.js";
import { DeepgramAdapter } from "../stt/deepgram.js";
import { SessionController, type ControllerOptions } from "./controller.js";
import type { ScreenEvent, Setup, StartRequest } from "./protocol.js";
import { readSettings, writeSettings } from "./settings.js";

/** The Mac app: one window showing the live transcript. */

const here = fileURLToPath(new URL(".", import.meta.url));
const demo = !app.isPackaged && process.argv.includes("--demo");

const NO_KEY = "No Deepgram key is saved on this Mac. See step 4 of the setup guide.";
const MIC_BLOCKED =
  "Your Mac is blocking this app from hearing audio. In Microphone settings, turn on Live Deposition Assistant, then reopen the app.";

let win: BrowserWindow | undefined;
let hasTranscript = false;
let closeConfirmed = false;
let blocker: number | undefined;

function emit(e: ScreenEvent): void {
  if (e.type === "line") hasTranscript = true;
  if (e.type === "state") {
    // Zoom is usually in front, so stop macOS from slowing this app down in the background.
    if (e.state === "listening") blocker ??= powerSaveBlocker.start("prevent-app-suspension");
    else if (e.state === "idle" && blocker !== undefined) {
      powerSaveBlocker.stop(blocker);
      blocker = undefined;
    }
  }
  if (win && !win.isDestroyed()) win.webContents.send("event", e);
}

async function liveAudio(req: StartRequest): Promise<AudioSource> {
  const inputs: CaptureInput[] = [];
  if (req.mic) inputs.push({ role: "mic", device: req.mic });
  if (req.remote) inputs.push({ role: "remote", device: req.remote });
  return new FfmpegCaptureSource({ inputs, platform: "darwin", ffmpegPath: findFfmpeg() });
}

function liveStt(): DeepgramAdapter {
  const apiKey = new Keychain().get("deepgram");
  if (!apiKey) throw new Error(NO_KEY);
  return new DeepgramAdapter({ apiKey });
}

const settingsPath = () => join(app.getPath("userData"), "settings.json");

function liveSetup(): Setup {
  let devices: string[];
  try {
    devices = listMacAudioDevices().map((d) => d.name);
    if (!new Keychain().has("deepgram")) return { devices, blocker: NO_KEY };
  } catch (e) {
    return { devices: [], blocker: (e as Error).message };
  }
  const saved = readSettings(settingsPath());
  const suggested = suggestDevices(devices.map((name, index) => ({ index, name })));
  const pick = (name?: string) => (name && devices.includes(name) ? name : undefined);
  return { devices, mic: pick(saved.mic) ?? suggested.mic, remote: pick(saved.remote) ?? suggested.remote };
}

async function main(): Promise<void> {
  await app.whenReady();
  const sources: Pick<ControllerOptions, "createAudio" | "createStt"> = demo
    ? (await import("./demo.js")).demoSources()
    : { createAudio: liveAudio, createStt: liveStt };
  const controller = new SessionController({ ...sources, emit });

  ipcMain.handle("setup", (): Setup => {
    if (demo) return { devices: ["Demo microphone", "Demo call"], mic: "Demo microphone", remote: "Demo call" };
    return liveSetup();
  });
  ipcMain.handle("start", async (_e, req: StartRequest) => {
    if (!demo) {
      // macOS treats every audio input as a microphone, the virtual cable included.
      if (!(await systemPreferences.askForMediaAccess("microphone"))) {
        emit({ type: "error", message: MIC_BLOCKED, micSettings: true });
        return;
      }
      writeSettings(settingsPath(), { mic: req.mic, remote: req.remote });
    }
    await controller.start(req);
  });
  ipcMain.handle("stop", () => controller.stop());
  ipcMain.handle("open-mic-settings", () =>
    shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone"),
  );

  win = new BrowserWindow({
    width: 620,
    height: 820,
    minWidth: 420,
    minHeight: 420,
    title: "Live Deposition Assistant",
    webPreferences: {
      preload: join(here, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      // Chromium would otherwise fetch a spelling dictionary from Google.
      spellcheck: false,
    },
  });
  // The window only ever shows its own page.
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());

  win.on("close", (e) => {
    if (closeConfirmed || (controller.state === "idle" && !hasTranscript)) return;
    e.preventDefault();
    const listening = controller.state !== "idle";
    const choice = dialog.showMessageBoxSync(win!, {
      type: "warning",
      message: listening ? "Stop listening and close?" : "Close and discard this transcript?",
      detail: "The transcript isn't saved. To keep it, select the text and copy it first.",
      buttons: ["Keep open", "Close"],
      defaultId: 0,
      cancelId: 0,
    });
    if (choice !== 1) return;
    closeConfirmed = true;
    void controller.stop().finally(() => win?.close());
  });
  app.on("window-all-closed", () => app.quit());
  await win.loadFile(join(here, "ui", "index.html"));
}

if (app.requestSingleInstanceLock()) {
  app.on("second-instance", () => win?.focus());
  main().catch((e: Error) => {
    dialog.showErrorBox("Live Deposition Assistant could not open", e.message);
    app.quit();
  });
} else app.quit();
