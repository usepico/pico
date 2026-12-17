// The window's preload, sandboxed: it puts the two calls the window needs on window.pico.
import { contextBridge, ipcRenderer } from "electron";
import type { Bridge } from "../src/bridge.ts";
import { channels } from "../src/channels.ts";

const bridge: Bridge = {
  connection: () => ipcRenderer.invoke(channels.connection),
  unopened: (endpoint) => ipcRenderer.invoke(channels.unopened, endpoint),
};

contextBridge.exposeInMainWorld("pico", bridge);
