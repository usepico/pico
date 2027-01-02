// @effect-diagnostics nodeBuiltinImport:off
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as Effect from "effect/Effect";
import { launchIn } from "@usepico/ui-desktop/launch";
import { partitionOf } from "@usepico/ui-desktop/socket-rule";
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

export const exited = (child: {
  once: (event: "exit", listener: (code: number | null) => void) => unknown;
}) => Effect.promise(() => new Promise<number | null>((done) => child.once("exit", done)));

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
