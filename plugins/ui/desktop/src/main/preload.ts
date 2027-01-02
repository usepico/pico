// @effect-diagnostics globalTimers:off
import { contextBridge, ipcRenderer, webFrame } from "electron";
import {
  bridge,
  chooseFolderChannel,
  closeWindowChannel,
  hasOverlayTitleBar,
  openFileChannel,
  type Room,
  roomChannels,
  roomMeta,
  titleBarAttribute,
} from "../bridge.ts";
import { colorTokens } from "../layer/bridge.ts";

contextBridge.exposeInMainWorld(bridge, {
  chooseFolder: () => ipcRenderer.invoke(chooseFolderChannel),
  openFile: (path: string) => ipcRenderer.invoke(openFileChannel, path),
  closeWindow: () => ipcRenderer.invoke(closeWindowChannel),
});

if (hasOverlayTitleBar(process.platform))
  document.addEventListener("DOMContentLoaded", () =>
    document.documentElement.setAttribute(titleBarAttribute, "overlay"),
  );

// The room that the app leaves for what it draws at the ends of the page's strip. It is asked for here, in the preload
// script, which runs before the page's first frame, and set as two custom properties that the page's own style reads.
const wholePixels = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
const roomStyle = (room: Partial<Room>) =>
  `:root { --pico-room-start: ${wholePixels(room.start)}px; --pico-room-end: ${wholePixels(room.end)}px; }`;
let roomKey = webFrame.insertCSS(
  roomStyle(ipcRenderer.sendSync(roomChannels.room) as Partial<Room>),
);
ipcRenderer.on(roomChannels.roomChanged, (_event, room: Partial<Room>) => {
  webFrame.removeInsertedCSS(roomKey);
  roomKey = webFrame.insertCSS(roomStyle(room));
});

// Whether the page says that it leaves room, as soon as its head has the meta tag, and that it does not once the
// page has loaded without one.
const sayRoom = (tag: Element | null) => {
  const ends = (tag?.getAttribute("content") ?? "").split(/\s+/u);
  ipcRenderer.send(roomChannels.says, { start: ends.includes("start"), end: ends.includes("end") });
};
const findMeta = () => document.querySelector(`meta[name="${roomMeta}"]`);
const watching = new MutationObserver(() => {
  const tag = findMeta();
  if (tag === null) return;
  watching.disconnect();
  sayRoom(tag);
});
watching.observe(document, { childList: true, subtree: true });
document.addEventListener("DOMContentLoaded", () => {
  watching.disconnect();
  sayRoom(findMeta());
});

// The colors of the page's theme that the app's page wears, as numbers: each token's computed color is painted on a
// canvas over the sidebar's and read back, so that only three whole numbers for each leave the page, never text.
const sampleColors = () => {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const probe = document.createElement("div");
  probe.style.cssText = "position: fixed; visibility: hidden; pointer-events: none;";
  document.body.append(probe);
  try {
    const read = (token: string) => {
      probe.style.color = "";
      probe.style.color = `var(--${token})`;
      return getComputedStyle(probe).color;
    };
    const under = read("sidebar");
    return Object.fromEntries(
      colorTokens.map((token) => {
        if (context === null) return [token, [0, 0, 0]];
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = under;
        context.fillRect(0, 0, 1, 1);
        context.fillStyle = read(token);
        context.fillRect(0, 0, 1, 1);
        const [red = 0, green = 0, blue = 0] = context.getImageData(0, 0, 1, 1).data;
        return [token, [red, green, blue]];
      }),
    );
  } finally {
    probe.remove();
  }
};
let sentColors = "";
let scheduled = false;
const sendColors = () => {
  scheduled = false;
  const colors = sampleColors();
  const text = JSON.stringify(colors);
  if (text === sentColors) return;
  sentColors = text;
  ipcRenderer.send(roomChannels.colors, colors);
};
const scheduleColors = () => {
  if (scheduled) return;
  scheduled = true;
  setTimeout(sendColors, 0);
};
document.addEventListener("DOMContentLoaded", () => {
  sendColors();
  const themed = new MutationObserver(scheduleColors);
  themed.observe(document.head, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
  });
  themed.observe(document.documentElement, { attributes: true });
  themed.observe(document.body, { attributes: true });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", scheduleColors);
});
