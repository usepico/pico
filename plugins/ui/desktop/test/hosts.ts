// @effect-diagnostics nodeBuiltinImport:off
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as Effect from "effect/Effect";
import { launchIn } from "@usepico/ui-desktop/launch";
import { partitionOf } from "@usepico/ui-desktop/socket-rule";
import type { Page } from "playwright";
import type { Window } from "./electron.ts";

// The homes whose pages are on screen in the app's window, as the home each one was opened for, in the order of the
// window's views. The pages the app itself draws are not counted.
export const shownHomes = async ({ app }: Window) => {
  const urls = await app.evaluate(({ BaseWindow, WebContentsView }) =>
    BaseWindow.getAllWindows().flatMap((window) =>
      window.contentView.children.flatMap((view) =>
        view instanceof WebContentsView &&
        view.getVisible() &&
        view.webContents.getURL().startsWith("app://pico/")
          ? [view.webContents.getURL()]
          : [],
      ),
    ),
  );
  return urls.map((url) => {
    const launch = launchIn(new URL(url).search);
    return launch._tag === "Home" ? launch.serverDir.replace(/\/data\/@usepico\/server$/u, "") : "";
  });
};

export const windowCount = ({ app }: Window) =>
  app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length);

// What hosts.json in the user data folder holds, as the homes in its order and the one that is current.
export const savedHosts = (userData: string) => {
  const saved: {
    current: string | null;
    hosts: Array<{
      key: string;
      hostId: string | null;
      name: string;
      routes: Array<{ home: string }>;
    }>;
  } = JSON.parse(readFileSync(`${userData}/hosts.json`, "utf8"));
  return {
    current: saved.hosts.find(({ key }) => key === saved.current)?.routes[0]?.home,
    homes: saved.hosts.map(({ routes }) => routes[0]?.home),
    hosts: saved.hosts,
  };
};

// Ends with the exit code of the process, also for one that ended before the call.
export const exited = (child: {
  readonly exitCode: number | null;
  once: (event: "exit", listener: (code: number | null) => void) => unknown;
}) =>
  Effect.promise(
    () =>
      new Promise<number | null>((done) => {
        if (child.exitCode === null) child.once("exit", done);
        else done(child.exitCode);
      }),
  );

// The key of the host of a home, which the app gives it, and the row that the app's menu draws for it.
const hostKey = (home: string) =>
  partitionOf({ _tag: "Home", serverDir: `${home}/data/@usepico/server` });

export const rowOf = (page: Page, home: string) =>
  page.locator(`[data-testid="ui/desktop/host-row"][data-key="${hostKey(home)}"]`);

// Writes hosts.json into a user data folder before the app starts: the homes in order, each with the name it shows and
// the id that its icon is drawn from, and the one shown first. The key of a host is what the app gives its home.
export const writeHostsFile = (
  userData: string,
  hosts: ReadonlyArray<{ readonly home: string; readonly name: string; readonly hostId?: string }>,
  current: string,
) => {
  const key = (home: string) =>
    partitionOf({ _tag: "Home", serverDir: `${home}/data/@usepico/server` });
  mkdirSync(userData, { recursive: true });
  writeFileSync(
    `${userData}/hosts.json`,
    JSON.stringify({
      current: key(current),
      hosts: hosts.map(({ home, name, hostId }) => ({
        key: key(home),
        hostId: hostId ?? null,
        name,
        routes: [{ _tag: "Local", home }],
      })),
    }),
  );
};

// The app's own page, which Playwright lists beside the pages of the hosts.
export const layerPageOf = ({ app }: Window) =>
  app.windows().find((each) => each.url().startsWith("data:text/html")) ?? undefined;

// The bounds of the app's own view in the window.
export const layerBounds = ({ app }: Window) =>
  app.evaluate(
    ({ BaseWindow, WebContentsView }) =>
      BaseWindow.getAllWindows().flatMap((window) =>
        window.contentView.children.flatMap((view) =>
          view instanceof WebContentsView && view.webContents.getURL().startsWith("data:text/html")
            ? [view.getBounds()]
            : [],
        ),
      )[0],
  );

// The page of the host whose home this is, once the window has opened it.
export const pageOfHome = ({ app }: Window, home: string) =>
  app.windows().find((each) => {
    if (!each.url().startsWith("app://pico/")) return false;
    const launch = launchIn(new URL(each.url()).search);
    return launch._tag === "Home" && launch.serverDir === `${home}/data/@usepico/server`;
  });

// A page of the home that is not pico's own, as a pico of an older release made it: it has window code of its own, which
// is not the code that runs, and it does not say that it leaves room in its strip.
export const writeOldPage = (home: string) => {
  const id = "0123456789ab";
  const desktop = `${home}/page/${id}/desktop`;
  mkdirSync(desktop, { recursive: true });
  writeFileSync(`${desktop}/index.html`, "<!doctype html><title>old</title><p>an older page</p>");
  writeFileSync(`${desktop}/main.js`, "// the window code of an older release");
  writeFileSync(`${desktop}/preload.cjs`, "// its preload script");
  writeFileSync(`${desktop}/layer-preload.cjs`, "// its app page's preload script");
  const file = (path: string, type: string) => ({ path, type, sha256: "", size: 1 });
  writeFileSync(
    `${home}/page/${id}/page.json`,
    JSON.stringify({
      id,
      version: "1",
      shells: { desktop: [file("index.html", "text/html")], phone: [] },
      code: { desktop: [file("main.js", "text/javascript")], phone: [] },
    }),
  );
  writeFileSync(
    `${home}/page/current.json`,
    JSON.stringify({ page: id, plugins: [], previous: null, pid: 1 }),
  );
};
