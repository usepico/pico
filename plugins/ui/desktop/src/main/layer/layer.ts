import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { type Room, roomChannels } from "../../bridge.ts";
import {
  type Colors,
  type HostEndpoint,
  type HostRow,
  layerChannels,
  type LayerState,
  type MenuCommand,
} from "../../layer/bridge.ts";
import type { LayerPage } from "./html.ts";
import type { HomeView, HostWindow, ViewContents } from "../home-view.ts";
import { type HostKey, hostKeyListener } from "../hosts/keys.ts";
import { decodeColors, decodeRoomSays } from "./room.ts";

// The height of the page's strip, which the app's name sits in, in CSS pixels at the page's zoom.
const stripHeight = 44;
// How long a page waits for the width of the name before it takes none, so that a page whose app layer does not
// answer still opens.
const sizeLimit = "1500 millis";

const Size = Schema.Struct({
  right: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 10_000 })),
  room: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 10_000 })),
});
const decodeSize = Schema.decodeUnknownOption(Size);

// What the window says of its hosts, as the app's page shows them.
export interface HostsShown {
  readonly hosts: ReadonlyArray<HostRow>;
  readonly current: string | null;
  readonly problem: string | null;
  readonly saveFailure: string | null;
}

export interface LayerInput<W> {
  readonly window: W;
  readonly preload: string;
  readonly page: LayerPage;
  readonly platform: NodeJS.Platform;
  // The zoom of the page of a host, as a factor.
  readonly zoomOf: (key: string) => number;
  readonly onKey: (key: HostKey) => void;
  // The person chose a host in the menu.
  readonly choose: (key: string) => void;
  // The page learned the id of a host from its pico.
  readonly identify: (key: string, hostId: string) => void;
  // The menu closed, or the layout changed: the page that is shown has the keys, and the views are laid out again.
  readonly menuClosed: () => void;
  readonly relayout: () => void;
}

// The app's own page: a view above the host views that holds the name of the current host and the menu of hosts. It is
// the only page that knows the list. A host's page gets a width to leave free at the start of its strip, and the
// colors of its theme go to this page as numbers.
export const openLayer = <W extends HostWindow<V>, V extends HomeView>(
  open: (options: { readonly preload: string }) => V,
  {
    window,
    preload,
    page,
    platform,
    zoomOf,
    onKey,
    choose,
    identify,
    menuClosed,
    relayout,
  }: LayerInput<W>,
) => {
  const view = open({ preload });
  const { webContents } = view;
  let shown: string | undefined;
  let hosts: HostsShown = { hosts: [], current: null, problem: null, saveFailure: null };
  const endpoints = new Map<string, HostEndpoint>();
  const colors = new Map<string, Colors>();
  const says = new Map<string, { readonly start: boolean; readonly end: boolean }>();
  let measured: { readonly right: number; readonly room: number } | undefined;
  let menuOpen = false;
  const measuredOnce = Promise.withResolvers<void>();
  const sized = Promise.race([measuredOnce.promise, Effect.runPromise(Effect.sleep(sizeLimit))]);
  const livingHosts = new Map<string, ViewContents>();

  const zoom = () => (shown === undefined ? 1 : zoomOf(shown));
  // A page that says it leaves no room at the start gets a strip of the app's own, and sits below it.
  const needsStrip = (key: string | undefined) =>
    key !== undefined && says.get(key)?.start === false;
  const room = (): Room => ({
    start: needsStrip(shown) ? 0 : (measured?.room ?? 0),
    end: 0,
  });
  const stateNow = (): LayerState => ({
    ...hosts,
    endpoints: [...endpoints.values()],
    colors: (shown === undefined ? undefined : colors.get(shown)) ?? null,
    windowWidth: Math.round((window.getContentSize()[0] ?? 0) / zoom()),
    strip: needsStrip(shown),
    platform,
  });
  const push = () => webContents.send(layerChannels.changed, stateNow());
  const fit = () => {
    const [width = 0, height = 0] = window.getContentSize();
    const strip = Math.round(stripHeight * zoom());
    // Closed, the view covers only the name, so that the page's own buttons and drag areas beside it work. Until the
    // name is measured it covers the strip, which it needs a size to be measured in.
    const reach =
      measured === undefined ? width : Math.min(width, Math.ceil(measured.right * zoom()));
    view.setBounds(
      menuOpen
        ? { x: 0, y: 0, width, height }
        : { x: 0, y: 0, width: needsStrip(shown) ? width : reach, height: strip },
    );
  };
  const tellRoom = () => {
    for (const host of livingHosts.values())
      if (!host.isDestroyed()) host.send(roomChannels.roomChanged, room());
  };
  const layout = () => {
    webContents.setZoomFactor(zoom());
    fit();
    push();
    tellRoom();
    relayout();
  };

  const fromLayer = (channel: string, act: (...args: ReadonlyArray<unknown>) => unknown) =>
    webContents.ipc.handle(channel, async ({ senderFrame }, ...args) => {
      if (senderFrame !== webContents.mainFrame)
        throw new Error("only the app's own page may ask this");
      return act(...args);
    });
  fromLayer(layerChannels.state, () => stateNow());
  fromLayer(layerChannels.opening, (open) => {
    if (typeof open !== "boolean" || open === menuOpen) return;
    menuOpen = open;
    fit();
    if (open) webContents.focus();
    else menuClosed();
  });
  fromLayer(layerChannels.size, (value) => {
    const size = decodeSize(value);
    if (size._tag === "None") throw new Error("the size is two numbers of pixels");
    measured = size.value;
    measuredOnce.resolve();
    fit();
    tellRoom();
  });
  fromLayer(layerChannels.choose, (key) => {
    if (typeof key === "string") choose(key);
  });

  fromLayer(layerChannels.hostId, (key, hostId) => {
    if (typeof key === "string" && typeof hostId === "string") identify(key, hostId);
  });

  webContents.on("before-input-event", hostKeyListener(platform, onKey));
  webContents.on("will-navigate", (event) => event.preventDefault());
  webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  webContents.session.setPermissionRequestHandler((_contents, _permission, answer) =>
    answer(false),
  );
  window.contentView.on("bounds-changed", () => {
    fit();
    push();
  });
  const load = webContents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page.html)}`);
  window.contentView.addChildView(view);
  fit();

  return {
    view,
    load,
    // A host's page asks for its room and says what it leaves, and sends its colors. Each is judged by the frame that
    // asked: only the page itself may.
    attach: (key: string, host: V) => {
      const { webContents: contents } = host;
      livingHosts.set(key, contents);
      contents.once("destroyed", () => livingHosts.delete(key));
      contents.ipc.on(roomChannels.room, (event) => {
        if (event.senderFrame !== contents.mainFrame) {
          event.returnValue = { start: 0, end: 0 };
          return;
        }
        void sized.then(() => {
          event.returnValue = room();
        });
      });
      contents.ipc.on(roomChannels.says, (event, value) => {
        const said = decodeRoomSays(value);
        if (event.senderFrame !== contents.mainFrame || said._tag === "None") return;
        says.set(key, said.value);
        if (key === shown) layout();
      });
      contents.ipc.on(roomChannels.colors, (event, value) => {
        const sent = decodeColors(value);
        if (event.senderFrame !== contents.mainFrame || sent === undefined) return;
        colors.set(key, sent);
        if (key === shown) push();
      });
      // A view added again moves above the others, so the host views added later never cover this one.
      window.contentView.addChildView(view);
    },
    // The page of this host is on screen.
    show: (key: string) => {
      shown = key;
      layout();
    },
    // The zoom of the page of this host changed.
    zoomed: (key: string) => {
      if (key === shown) layout();
    },
    // The page of a host reached its pico, which is now where this page can ask who the host is.
    reached: (endpoint: HostEndpoint) => {
      endpoints.set(endpoint.key, endpoint);
      push();
    },
    showHosts: (next: HostsShown) => {
      hosts = next;
      push();
    },
    // Where a page's view starts below the window's top edge: after the strip of the app's own, when it draws one.
    topOf: (key: string) => (needsStrip(key) ? Math.round(stripHeight * zoom()) : 0),
    menu: (command: MenuCommand) => {
      if (command === "close" && menuOpen) {
        menuOpen = false;
        fit();
      }
      webContents.send(layerChannels.menu, command);
    },
    isMenuOpen: () => menuOpen,
    layout,
  };
};
