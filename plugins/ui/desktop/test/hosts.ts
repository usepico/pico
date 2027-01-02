// @effect-diagnostics nodeBuiltinImport:off
import { readFileSync } from "node:fs";
import * as Effect from "effect/Effect";
import { launchIn } from "@usepico/ui-desktop/launch";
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
