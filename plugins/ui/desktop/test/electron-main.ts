// @effect-diagnostics nodeBuiltinImport:off globalJsonInEffect:off globalTimers:off
import {
  app,
  BaseWindow,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  MenuItem,
  session,
  shell,
  WebContentsView,
} from "electron";
import { renameSync, writeFileSync } from "node:fs";
import * as Schema from "effect/Schema";
import { watchOwner } from "./owner.ts";

watchOwner();

const harness = {
  opened: new Array<string>(),
  // How often the app asked to start again. The request is recorded and the quit that follows is skipped once, so the window stays for the test to read.
  relaunched: 0,
  unguardedWindows: 0,
  // How each folder dialog ends, in turn: with a folder, cancelled, or with why it could not open.
  // One without an answer is cancelled.
  folders: new Array<{ readonly folder: string | null } | { readonly problem: string }>(),
  // The path of each ask to open a file in the system's default app, and each answer in turn: "" when an app
  // opened it, else Electron's error. One without an answer is "".
  openedPaths: new Array<string>(),
  openAnswers: new Array<string>(),
  // The path of each file shown in its folder.
  shownPaths: new Array<string>(),
  // The options of each folder dialog that opened.
  dialogs: new Array<unknown>(),
  // With PICO_TEST_FRAMES set: a sample of the colors of each frame the first window paints, from its first.
  frames: new Array<ReadonlyArray<string>>(),
  // With PICO_TEST_FRAMES set: what the page itself computes in each animation frame from its first, as runs
  // of frames that computed the same.
  pageFrames: new Array<{
    readonly firstFrame: number;
    frames: number;
    readonly at: number;
    readonly background: string;
    readonly sidebar: string;
    readonly root: string;
    readonly body: string;
    readonly sessions: string;
  }>(),
};
const record = (url: string) => Promise.resolve(void harness.opened.push(url));
const answer = async (...args: ReadonlyArray<unknown>) => {
  harness.dialogs.push(args.at(-1));
  const next = harness.folders.shift() ?? { folder: null };
  if ("problem" in next) throw new Error(next.problem);
  return next.folder === null
    ? { canceled: true, filePaths: [] }
    : { canceled: false, filePaths: [next.folder] };
};
const openPath = (path: string) => {
  harness.openedPaths.push(path);
  return Promise.resolve(harness.openAnswers.shift() ?? "");
};
const showItemInFolder = (path: string) => void harness.shownPaths.push(path);
// The window a web contents is in: a BrowserWindow's own, or the BaseWindow that holds it as a view.
const windowOf = (contents: Electron.WebContents) =>
  BrowserWindow.fromWebContents(contents) ??
  BaseWindow.getAllWindows().find((each) =>
    each.contentView.children.some(
      (child) => child instanceof WebContentsView && child.webContents === contents,
    ),
  );
app.on("web-contents-created", () => {
  if (
    shell.openExternal !== record ||
    shell.openPath !== openPath ||
    shell.showItemInFolder !== showItemInFolder ||
    dialog.showOpenDialog !== answer
  )
    harness.unguardedWindows += 1;
});
// A hidden window paints one frame a second under Xvfb, so each click waits seconds for a stable box.
if (process.platform === "linux" && process.env["PICO_TEST_HIDDEN"] === undefined)
  app.on("web-contents-created", (_event, contents) => {
    contents.once("ready-to-show", () => {
      const window = windowOf(contents);
      // Xvfb's resting pointer is inside every shown window and sends it mouse events of its own.
      window?.setIgnoreMouseEvents(true);
      window?.showInactive();
    });
  });
// Playwright's connection makes a hidden page run as if it were shown, so a test of what a window that is
// never shown does starts the app on its own and reads this file.
const shownReport = process.env["PICO_TEST_SHOWN_REPORT"];
if (shownReport !== undefined)
  app.on("web-contents-created", (_event, contents) => {
    const within = <T>(wait: Promise<T>, otherwise: T) =>
      Promise.race([wait, new Promise<T>((done) => setTimeout(() => done(otherwise), 10_000))]);
    const ready = within(
      new Promise<boolean>((done) => contents.once("ready-to-show", () => done(true))),
      false,
    );
    contents.once("did-finish-load", async () => {
      const readyToShow = await ready;
      const seen: unknown = await contents.executeJavaScript(`new Promise((done) => {
        const answer = (frames) => done({ state: document.visibilityState, frames });
        requestAnimationFrame(() => answer(1));
        setTimeout(() => answer(0), 10000);
      })`);
      // A reader polling for the file must never see it half written.
      writeFileSync(`${shownReport}.part`, JSON.stringify({ ...Object(seen), readyToShow }));
      renameSync(`${shownReport}.part`, shownReport);
    });
  });
if (process.env["PICO_TEST_FRAMES"] !== undefined) {
  // The page runs in a partition of its own, so every session gets the recorder as it is made.
  const recorded = new WeakSet<Electron.Session>();
  const recordFrames = (each: Electron.Session) => {
    if (recorded.has(each)) return;
    recorded.add(each);
    each.registerPreloadScript({
      type: "frame",
      filePath: new URL("frame-recorder.cjs", import.meta.url).pathname,
    });
  };
  app.on("session-created", recordFrames);
  void app.whenReady().then(() => recordFrames(session.defaultSession));
  let count = 0;
  ipcMain.on("pico-test-frame", (_event, frame: (typeof harness.pageFrames)[number]) => {
    const last = harness.pageFrames.at(-1);
    if (
      last !== undefined &&
      last.background === frame.background &&
      last.sidebar === frame.sidebar &&
      last.root === frame.root &&
      last.body === frame.body &&
      last.sessions === frame.sessions
    )
      last.frames += 1;
    else harness.pageFrames.push({ ...frame, firstFrame: count, frames: 1 });
    count += 1;
  });
  app.on("web-contents-created", (_event, contents) => {
    // A hidden window delivers no frame subscription, so the compositor's current frame is read again as soon as the last read ends, from when the window is ready to show.
    const sample = async () => {
      if (contents.isDestroyed()) return;
      try {
        const image = await contents.capturePage(undefined, { stayHidden: true });
        const { width, height } = image.getSize();
        if (width === 0 || height === 0) throw new Error("no frame yet");
        const bitmap = image.toBitmap();
        const colorAt = (x: number, y: number) => {
          const at = (Math.floor(y * (height - 1)) * width + Math.floor(x * (width - 1))) * 4;
          return `#${[2, 1, 0].map((channel) => (bitmap[at + channel] ?? 0).toString(16).padStart(2, "0")).join("")}`;
        };
        harness.frames.push([
          colorAt(0.5, 0.5),
          colorAt(0.01, 0.5),
          colorAt(0.99, 0.99),
          colorAt(0.5, 0.01),
        ]);
      } catch {
        // Nothing is captured before the first paint.
      }
      void sample();
    };
    contents.once("ready-to-show", () => void sample());
  });
}
app.relaunch = () => {
  harness.relaunched += 1;
  const quit = app.quit.bind(app);
  app.quit = () => {
    app.quit = quit;
  };
};
shell.openExternal = record;
shell.openPath = openPath;
shell.showItemInFolder = showItemInFolder;
dialog.showOpenDialog = answer;
// A menu item with a click of its own, which Electron's default menu has none of on macOS.
if (process.env["PICO_TEST_PROBE_MENU"] !== undefined) {
  const current = Menu.getApplicationMenu.bind(Menu);
  Menu.getApplicationMenu = () => {
    const menu = current();
    if (menu !== null && !menu.items.some((each) => each.label === "Probe"))
      menu.append(
        new MenuItem({
          label: "Probe",
          submenu: [
            {
              label: "Probe click",
              click: () => void shell.openExternal("https://probe.example/"),
            },
          ],
        }),
      );
    return menu;
  };
}
// The app's window is a BaseWindow that holds its page in a view, which BrowserWindow.getAllWindows does not list. Tests
// that read the first window there get it, with the page's webContents as a BrowserWindow has it.
const listWindows = BrowserWindow.getAllWindows.bind(BrowserWindow);
BrowserWindow.getAllWindows = () => [
  ...listWindows(),
  ...(BaseWindow.getAllWindows()
    .filter((each) => !(each instanceof BrowserWindow))
    .map((each) =>
      Object.defineProperty(each, "webContents", {
        configurable: true,
        get: () =>
          each.contentView.children.flatMap((child) =>
            child instanceof WebContentsView ? [child.webContents] : [],
          )[0],
      }),
    ) as unknown as Array<BrowserWindow>),
];
Object.assign(globalThis, { harness });

const root = new URL("../", import.meta.url);
const packageJson: { readonly default: unknown } = await import(
  new URL("package.json", root).href,
  {
    with: { type: "json" },
  }
);
const { main } = Schema.decodeUnknownSync(Schema.Struct({ main: Schema.String }))(
  packageJson.default,
);
await import(new URL(main, root).href);
