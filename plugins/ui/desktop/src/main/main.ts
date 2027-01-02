import {
  app,
  BaseWindow,
  dialog,
  Menu,
  protocol,
  shell,
  webContents,
  WebContentsView,
} from "electron";
import { font, script } from "pico:layer";
import { layerPage } from "../layer/html.ts";
import type { WindowContext } from "../window-context.ts";
import { start } from "./start.ts";

declare global {
  namespace Electron {
    interface WebPreferences {
      // Without it, a view's page gets no ready-to-show and no frames while its window is hidden.
      show?: boolean;
    }
    interface WebContents {
      once(
        event: "ready-to-show" | "destroyed" | "will-prevent-unload",
        listener: () => void,
      ): this;
    }
  }
}

// Electron emits ready only after the main module has finished evaluating, so the loader must not wait
// for what this returns.
export default ({ dir, failed }: WindowContext) =>
  start<BaseWindow, WebContentsView>(
    {
      app,
      protocol,
      menu: {
        current: () => Menu.getApplicationMenu(),
        install: (template) => Menu.setApplicationMenu(Menu.buildFromTemplate(template)),
      },
      openExternal: (url) => shell.openExternal(url),
      openPath: (path) => shell.openPath(path),
      showItemInFolder: (path) => shell.showItemInFolder(path),
      focusedContents: () => webContents.getFocusedWebContents() ?? undefined,
      openWindow: (options) => new BaseWindow(options),
      // A partition with no "persist:" in its name keeps nothing, and no host's page shares it.
      openLayerView: ({ preload }) => {
        const view = new WebContentsView({
          webPreferences: {
            partition: "pico-app-layer",
            preload,
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
            spellcheck: false,
            show: true,
          },
        });
        view.setBackgroundColor("#00000000");
        return view;
      },
      openView: ({ partition, preload }) =>
        new WebContentsView({
          // Electron's spellchecker downloads its dictionaries from Google on Windows and Linux.
          webPreferences: {
            partition,
            preload,
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
            spellcheck: false,
            show: true,
          },
        }),
      showOpenDialog: (window, options) => dialog.showOpenDialog(window, options),
    },
    {
      argv: process.argv,
      env: process.env,
      dir,
      failed,
      platform: process.platform,
      layer: layerPage({ script, font }),
    },
  );
