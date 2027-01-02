// @effect-diagnostics nodeBuiltinImport:off globalJsonInEffect:off globalTimers:off globalDate:off globalFetch:off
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
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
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
    const ready = new Promise<boolean>((done) => contents.once("ready-to-show", () => done(true)));
    contents.once("did-finish-load", async () => {
      if (!contents.getURL().startsWith("app://pico/")) return;
      const readyToShow = await Promise.race([
        ready,
        new Promise<boolean>((done) => setTimeout(() => done(false), 10_000)),
      ]);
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
// A page and its frames that send a request to app://pico/leave/<who>/<event> as they go are written here, one path
// a line, as the request leaves. The file is appended to synchronously, as the process may end right after.
const leaves = process.env["PICO_TEST_LEAVES"];
if (leaves !== undefined)
  app.on("web-contents-created", (_event, contents) =>
    contents.session.webRequest.onSendHeaders({ urls: ["app://pico/leave/*"] }, ({ url }) =>
      appendFileSync(leaves, `${new URL(url).pathname}\n`),
    ),
  );
// With PICO_TEST_LEAVING set, and PICO_TEST_LEAVES for where to write: the first page that loads gets handlers for
// beforeunload, pagehide and unload, in itself and in an iframe it adds, that each send a request to
// app://pico/leave/<who>/<event>. Then, as the mode says, the window is asked to close ("close"), the app to quit
// ("quit"), the window to close three times while the page cancels the first two ("cancel"), or the window to close
// after the page's script stopped ending ("hang", and "hang without handlers" with no handlers), or the page to close
// itself ("self close"). Node's warnings are written as "/warning <name>". Each ask writes
// "/asked <ms>", and a cancel writes "/alive <whether the page is still there>" after each ask. A page under
// Playwright's connection is never given up on, so this runs in the app on its own.
const leaving = process.env["PICO_TEST_LEAVING"];
// Runs in a page or frame, which allows no eval, so the script is a function called in place.
const install = (who: string, cancels: boolean) => {
  for (const event of ["beforeunload", "pagehide", "unload"])
    addEventListener(event, (leaving) => {
      void fetch(`app://pico/leave/${who}/${event}`, { keepalive: true, mode: "no-cors" }).catch(
        () => {},
      );
      if (
        event === "beforeunload" &&
        (globalThis as { cancelLeaving?: boolean }).cancelLeaving === true
      )
        leaving.preventDefault();
    });
  Object.assign(globalThis, { cancelLeaving: cancels });
};
const call = (who: string) =>
  `(${install.toString()})(${JSON.stringify(who)}, ${leaving === "cancel"})`;
// The frame is the page's own frame.html, sandboxed as the page sandboxes its frames.
const frameUrl = process.env["PICO_TEST_LEAVING_FRAME"];
const addFrame = `(() => {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts allow-forms");
  frame.src = ${JSON.stringify(frameUrl)};
  document.body.append(frame);
})()`;
if (leaving !== undefined && leaves !== undefined) {
  process.on("warning", ({ name }) => appendFileSync(leaves, `/warning ${name}\n`));
  // The requests of the last frames to go are still on their way when the last window is gone.
  app.on("will-quit", (event) => {
    event.preventDefault();
    setTimeout(() => app.exit(0), 500);
  });
  app.on("web-contents-created", (_event, contents) =>
    contents.once("did-finish-load", async () => {
      // The app's own page is not the page the modes are about.
      if (!contents.getURL().startsWith("app://pico/")) return;
      const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
      const ask = () => {
        appendFileSync(leaves, `/asked ${Date.now()}\n`);
        if (leaving === "quit") app.quit();
        else windowOf(contents)?.close();
      };
      if (leaving === "self close") {
        appendFileSync(leaves, `/asked ${Date.now()}\n`);
        void contents.executeJavaScript("window.close()");
        return;
      }
      if (leaving !== "hang without handlers") {
        await contents.executeJavaScript(call("page"));
        await contents.executeJavaScript(addFrame);
        for (let tries = 0; tries < 100; tries += 1) {
          const frame = contents.mainFrame.frames.find((each) => each.url.endsWith("/frame.html"));
          if (frame !== undefined) {
            await frame.executeJavaScript(call("frame"));
            break;
          }
          await wait(100);
        }
      }
      if (leaving.startsWith("hang"))
        void contents.executeJavaScript(`setTimeout(() => { for (;;); }, 0)`);
      await wait(1000);
      ask();
      if (leaving !== "cancel") return;
      // More cancelled closes than the ten listeners of one event that Node warns about.
      for (const round of Array.from({ length: 12 }, (_, index) => index + 1)) {
        await wait(400);
        appendFileSync(leaves, `/alive ${!contents.isDestroyed()}\n`);
        if (round === 12) await contents.executeJavaScript("globalThis.cancelLeaving = false");
        ask();
      }
    }),
  );
}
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
  ipcMain.on("pico-test-frame", (event, frame: (typeof harness.pageFrames)[number]) => {
    // The app's own page is not the page whose frames the tests read.
    if (!event.sender.getURL().startsWith("app://pico/")) return;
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
    contents.once("ready-to-show", () => {
      if (contents.getURL().startsWith("app://pico/")) void sample();
    });
  });
}
// With PICO_TEST_LAUNCH_LOG set, each start of the app appends "start <pid> <whether it got the lock of its user
// data folder> <its arguments as JSON>" to that file. With PICO_TEST_RELAUNCH_GATE as well, the app really starts again
// when it asks to, and the file says "relaunch <its arguments>". Each ask waits for the file "<gate>.<n>", n
// counted from 1 over every app of the chain, so that a test changes what the next app finds first. Without them the
// ask is recorded and the quit that follows is skipped once, so the window stays for the test to read.
const launchLog = process.env["PICO_TEST_LAUNCH_LOG"];
const relaunchGate = process.env["PICO_TEST_RELAUNCH_GATE"];
if (launchLog !== undefined) {
  const lockFor = app.requestSingleInstanceLock.bind(app);
  app.requestSingleInstanceLock = (data) => {
    const got = lockFor(data);
    appendFileSync(
      launchLog,
      `start ${process.pid} ${got} ${JSON.stringify(process.argv.slice(1))}\n`,
    );
    return got;
  };
}
// With PICO_TEST_NO_HOST_IDS set, the app's own page opens no WebSocket, so it never learns a host's id and the icon a
// hosts.json written before the start gives stays.
if (process.env["PICO_TEST_NO_HOST_IDS"] !== undefined)
  app.on("web-contents-created", (_event, contents) => {
    if (contents.session !== session.fromPartition("pico-app-layer")) return;
    contents.session.webRequest.onBeforeRequest(
      { urls: ["ws://*/*", "wss://*/*"] },
      (_details, answer) => answer({ cancel: true }),
    );
  });
// Each page of the app that finishes loading is written as "loaded <pid> <its URL without the query> <its text>".
if (launchLog !== undefined)
  app.on("web-contents-created", (_event, contents) =>
    contents.on("did-finish-load", async () => {
      if (!contents.getURL().startsWith("app://pico/")) return;
      const text: unknown = await contents
        .executeJavaScript("document.body.innerText")
        .catch(() => "");
      appendFileSync(
        launchLog,
        `loaded ${process.pid} ${contents.getURL().split("?")[0]} ${JSON.stringify(text)}\n`,
      );
    }),
  );
if (launchLog !== undefined && relaunchGate !== undefined) {
  const relaunch = app.relaunch.bind(app);
  app.relaunch = (options) => {
    const asked =
      readFileSync(launchLog, "utf8")
        .split("\n")
        .filter((line) => line.startsWith("relaunch ")).length + 1;
    appendFileSync(launchLog, `relaunch ${JSON.stringify(options?.args ?? [])}\n`);
    while (!existsSync(`${relaunchGate}.${asked}`))
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    relaunch(options);
  };
} else {
  app.relaunch = () => {
    harness.relaunched += 1;
    const quit = app.quit.bind(app);
    app.quit = () => {
      app.quit = quit;
    };
  };
}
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
            child instanceof WebContentsView && child.webContents.getURL().startsWith("app://pico/")
              ? [child.webContents]
              : [],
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
