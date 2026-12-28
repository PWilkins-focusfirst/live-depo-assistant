import { contextBridge, ipcRenderer } from "electron";
import type { DepoApi, ScreenEvent } from "./protocol.js" with { "resolution-mode": "import" };

/** The only bridge between the screen and the app. The screen itself has no system access. */
const api: DepoApi = {
  setup: () => ipcRenderer.invoke("setup"),
  start: (req) => ipcRenderer.invoke("start", req),
  stop: () => ipcRenderer.invoke("stop"),
  openMicSettings: () => ipcRenderer.invoke("open-mic-settings"),
  onEvent: (fn) => {
    ipcRenderer.on("event", (_e, ev: ScreenEvent) => fn(ev));
  },
};

contextBridge.exposeInMainWorld("depo", api);
