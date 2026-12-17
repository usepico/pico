// The window's preload, sandboxed: it puts the calls the window needs on window.pico.
import { contextBridge, ipcRenderer } from "electron";
import type { Bridge } from "../src/bridge.ts";
import { channels } from "../src/channels.ts";

const load: unknown = ipcRenderer.sendSync(channels.load);

const bridge: Bridge = {
  connection: () => ipcRenderer.invoke(channels.connection),
  unopened: (endpoint) => ipcRenderer.invoke(channels.unopened, endpoint),
  sql: (sql, params, mode) => ipcRenderer.invoke(channels.sql, load, sql, params, mode),
};

contextBridge.exposeInMainWorld("pico", bridge);
