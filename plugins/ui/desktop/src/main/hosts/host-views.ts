import * as Effect from "effect/Effect";
import type { Home } from "@usepico/ui-page/home";
import { pageWritten, writeLimit } from "../../launch.ts";
import { type HomeView, type HomeViewParts, type HostWindow, openHomeView } from "../home-view.ts";
import { type HostKey, hostKeyListener } from "./keys.ts";
import type { ShownHost } from "./opening.ts";

export interface HostViewsInput<W, V> {
  readonly window: W;
  readonly preload: string;
  readonly platform: NodeJS.Platform;
  // Whether the page of this home has window code other than the one that runs, which makes the app start again.
  // Only the home the loader used may: the window code of any other home never runs.
  readonly startsAgain: (home: Home, code: string | undefined) => boolean;
  readonly relaunch: () => void;
  readonly onKey: (key: HostKey) => void;
  // Where the view of a host starts below the top of the window, and what to do when a view is added, a host is
  // shown or the zoom of a host's page changes.
  readonly topOf: (key: string) => number;
  readonly attach: (key: string, view: V) => void;
  readonly onShown: (key: string) => void;
  readonly onZoom: (key: string) => void;
  // The page of a host opened a WebSocket to its pico/server.
  readonly onReached: (key: string, home: Home) => void;
  // Whether something else holds the keys, as the app's menu does while it is open.
  readonly focusHeld: () => boolean;
  // Called when a view has painted its page for the first time.
  readonly onPainted: () => void;
}

interface Live<V> {
  readonly view: V;
  readonly home: Home;
  painted: boolean;
  crashed: boolean;
}

// The views of the window: one for each host visited since the start, in a partition of its own, and the one
// shown. A host that has none is opened when first shown. A page that closes itself or whose renderer is gone
// leaves the others, the window and the list in place, and the next show of its host opens it again.
export const openHostViews = <W extends HostWindow<V>, V extends HomeView>(
  parts: HomeViewParts<W, V>,
  {
    window,
    preload,
    platform,
    startsAgain,
    relaunch,
    onKey,
    onPainted,
    topOf,
    attach,
    onShown,
    onZoom,
    onReached,
    focusHeld,
  }: HostViewsInput<W, V>,
) => {
  const live = new Map<string, Live<V>>();
  const opened = new Set<string>();
  let shownKey: string | undefined;
  // The host that was asked for last, which a view that paints later than that shows only if it still is.
  let wanted: string | undefined;
  let closing: "no" | "waiting" | "now" = "no";
  const keyListener = hostKeyListener(platform, onKey);

  const fit = () => {
    const [width = 0, height = 0] = window.getContentSize();
    for (const [key, { view }] of live) {
      const top = topOf(key);
      view.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) });
    }
  };
  // A menu bar changes the content area without a "resize" of the window.
  window.contentView.on("bounds-changed", fit);

  // The menu's reload, zoom and developer tools act on the focused view, so the shown view has the focus whenever
  // the window has it, except while developer tools hold it.
  const focusShown = () => {
    const entry = shownKey === undefined ? undefined : live.get(shownKey);
    if (entry !== undefined && !focusHeld() && !entry.view.webContents.isDevToolsFocused())
      entry.view.webContents.focus();
  };
  window.on("focus", focusShown);

  const reveal = (key: string, focus: boolean) => {
    const entry = live.get(key);
    if (entry === undefined) return;
    for (const [other, { view }] of live) if (other !== key) view.setVisible(false);
    entry.view.setVisible(true);
    shownKey = key;
    onShown(key);
    if (focus) focusShown();
  };

  const discard = (key: string, entry: Live<V>) => {
    live.delete(key);
    window.contentView.removeChildView(entry.view);
    entry.view.webContents.close({ waitForBeforeUnload: false });
  };

  const open = ({ key, home }: ShownHost, focus: boolean) => {
    const { view, load } = openHomeView(parts, {
      window,
      home,
      preload,
      platform,
      startsAgain: (code) => startsAgain(home, code),
      relaunch,
      reached: () => onReached(key, home),
      reopened: opened.has(key),
    });
    opened.add(key);
    const entry: Live<V> = { view, home, painted: false, crashed: false };
    live.set(key, entry);
    const { webContents } = view;
    webContents.on("before-input-event", keyListener);
    webContents.on("zoom-changed", () => onZoom(key));
    webContents.on("render-process-gone", () => {
      entry.crashed = true;
    });
    webContents.once("destroyed", () => {
      if (live.get(key) !== entry) return;
      live.delete(key);
      if (live.size > 0) return;
      closing = "now";
      window.close();
    });
    webContents.on("will-prevent-unload", () => {
      closing = "no";
    });
    webContents.once("ready-to-show", () => {
      entry.painted = true;
      onPainted();
      if (wanted === key) reveal(key, focus);
    });
    fit();
    // Below the page on screen, which covers it until it has painted: a view that is not visible paints no first frame,
    // and one above would show its blank page first.
    window.contentView.addChildView(view, 0);
    attach(key, view);
    return load();
  };

  // Shows the host's page, opening it when it has none or its page is gone. Resolves when that page has loaded.
  const show = (host: ShownHost, { focus }: { readonly focus: boolean }) => {
    wanted = host.key;
    const entry = live.get(host.key);
    if (entry !== undefined && entry.crashed) discard(host.key, entry);
    const kept = live.get(host.key);
    if (kept === undefined) return open(host, focus);
    if (kept.painted) reveal(host.key, focus);
    return Promise.resolve();
  };

  // A close writes what the pages keep, all at once, so that a page that never answers delays the close by one
  // limit and not one for each host. Then each page is asked to close with its beforeunload, pagehide and unload
  // handlers. The window closes once its last page is gone, whatever closed the page. A handler that cancels keeps
  // the page and the window, and the next close asks again.
  window.on("close", (event) => {
    if (closing === "now") return;
    event.preventDefault();
    if (closing === "waiting") return;
    closing = "waiting";
    const pages = [...live.values()];
    Effect.forEach(
      pages,
      ({ view }) =>
        Effect.tryPromise(() =>
          view.webContents.executeJavaScript(`globalThis.${pageWritten}?.()`),
        ).pipe(Effect.timeout(writeLimit), Effect.ignore()),
      { concurrency: "unbounded" },
    ).pipe(
      Effect.andThen(
        Effect.sync(() => {
          for (const { view } of pages)
            if (!view.webContents.isDestroyed())
              view.webContents.close({ waitForBeforeUnload: true });
        }),
      ),
      Effect.runFork,
    );
  });

  return {
    show,
    // The key of the host whose page is on screen.
    shown: () => shownKey,
    focusShown,
    refit: fit,
    zoomOf: (key: string) => live.get(key)?.view.webContents.getZoomFactor() ?? 1,
    // The contents of the page on screen, which the menu's zoom, reload and developer tools act on.
    shownContents: () =>
      shownKey === undefined ? undefined : live.get(shownKey)?.view.webContents,
  };
};
