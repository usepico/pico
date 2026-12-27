import { contextBridge, ipcRenderer } from "electron";
import { bridge, chooseFolderChannel, hasOverlayTitleBar, titleBarAttribute } from "../bridge.ts";

contextBridge.exposeInMainWorld(bridge, {
  chooseFolder: () => ipcRenderer.invoke(chooseFolderChannel),
});

if (hasOverlayTitleBar(process.platform))
  document.addEventListener("DOMContentLoaded", () =>
    document.documentElement.setAttribute(titleBarAttribute, "overlay"),
  );
