import { contextBridge, ipcRenderer } from "electron";
import { hasOverlayTitleBar, titleBarAttribute } from "../bridge.ts";
import {
  layerBridge,
  layerChannels,
  type LayerBridge,
  type LayerState,
  type MenuCommand,
} from "./bridge.ts";

const bridge: LayerBridge = {
  state: () => ipcRenderer.invoke(layerChannels.state),
  onChange: (listener) =>
    void ipcRenderer.on(layerChannels.changed, (_event, state: LayerState) => listener(state)),
  onMenu: (listener) =>
    void ipcRenderer.on(layerChannels.menu, (_event, command: MenuCommand) => listener(command)),
  opening: (open) => ipcRenderer.invoke(layerChannels.opening, open),
  size: (size) => ipcRenderer.invoke(layerChannels.size, size),
  choose: (key) => ipcRenderer.invoke(layerChannels.choose, key),
  hostId: (key, hostId) => ipcRenderer.invoke(layerChannels.hostId, key, hostId),
};

contextBridge.exposeInMainWorld(layerBridge, bridge);

if (hasOverlayTitleBar(process.platform))
  document.addEventListener("DOMContentLoaded", () =>
    document.documentElement.setAttribute(titleBarAttribute, "overlay"),
  );
