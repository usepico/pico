import { contextBridge, ipcRenderer } from "electron";
import {
  bridge,
  chooseFolderChannel,
  closeWindowChannel,
  hasOverlayTitleBar,
  titleBarAttribute,
} from "../bridge.ts";

contextBridge.exposeInMainWorld(bridge, {
  chooseFolder: () => ipcRenderer.invoke(chooseFolderChannel),
  closeWindow: () => ipcRenderer.invoke(closeWindowChannel),
});

if (hasOverlayTitleBar(process.platform))
  document.addEventListener("DOMContentLoaded", () =>
    document.documentElement.setAttribute(titleBarAttribute, "overlay"),
  );
