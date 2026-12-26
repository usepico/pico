import { contextBridge, ipcRenderer } from "electron";
import { bridge, chooseFolderChannel } from "../bridge.ts";

contextBridge.exposeInMainWorld(bridge, {
  chooseFolder: () => ipcRenderer.invoke(chooseFolderChannel),
});
