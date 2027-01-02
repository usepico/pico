import { homedir } from "node:os";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Electron from "electron";
import { hostNameOf } from "@usepico/devices/host-name";
import { HostId } from "@usepico/devices/api";
import { homeFrom, launchOf } from "@usepico/ui-page/home";
import { hasOverlayTitleBar } from "../bridge.ts";
import { scheme } from "../launch.ts";
import { layerPreloadFile, preloadFile } from "../window-files.ts";
import type { LayerPage } from "../layer/html.ts";
import { type PageRole, templateOf } from "./menu.ts";
import { type HostsShown, openLayer } from "./layer/layer.ts";
import { serverEndpoint } from "./socket-rule.ts";
import { typed } from "./waiting.ts";
import { codeIn } from "./code.ts";
import { keptPreload } from "./kept-preload.ts";
import type { HomeView, HomeViewParts, HostWindow } from "./home-view.ts";
import { openHostViews } from "./hosts/host-views.ts";
import type { HostKey } from "./hosts/keys.ts";
import { openHosts } from "./hosts/hosts.ts";
import { readHosts } from "./hosts/host-store.ts";
import { openingOf, picoInstalledIn } from "./hosts/opening.ts";
import { decodeSecondStart, type SecondStart } from "./hosts/second-start.ts";
import { desktopOf } from "./routes.ts";

// The parts of Electron the main process uses, so a test can pass fakes.
export interface ElectronParts<W extends HostWindow<V>, V extends HomeView> extends HomeViewParts<
  W,
  V
> {
  readonly app: {
    readonly commandLine: { readonly hasSwitch: (name: string) => boolean };
    readonly setActivationPolicy: (policy: "accessory") => void;
    readonly whenReady: () => Promise<void>;
    readonly on: {
      (event: "window-all-closed", listener: () => void): void;
      (
        event: "second-instance",
        listener: (
          event: unknown,
          argv: Array<string>,
          cwd: string,
          additionalData: unknown,
        ) => void,
      ): void;
    };
    // Whether this app got the lock of its user data folder. A second app is refused and quits.
    readonly requestSingleInstanceLock: (additionalData: SecondStart) => boolean;
    readonly getPath: (name: "userData") => string;
    readonly relaunch: (options: { readonly args: Array<string> }) => void;
    readonly quit: () => void;
  };
  readonly protocol: Pick<Electron.Protocol, "registerSchemesAsPrivileged">;
  readonly menu: {
    readonly current: () => Electron.Menu | null;
    readonly install: (template: Array<Electron.MenuItemConstructorOptions>) => void;
  };
  readonly openWindow: (options: Electron.BaseWindowConstructorOptions) => W;
  readonly focusedContents: () => Electron.WebContents | undefined;
}

export interface Process {
  readonly argv: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly dir: string;
  // The page whose window code did not load, when this is the app's copy.
  readonly failed?: string | undefined;
  readonly platform: NodeJS.Platform;
  // The app's own page, which holds the name of the host and the menu of hosts.
  readonly layer: LayerPage;
}

// Added to the arguments of an app that starts again for new window code.
const relaunchedFlag = "--pico-relaunched";

export const start = <W extends HostWindow<V>, V extends HomeView>(
  parts: ElectronParts<W, V>,
  { argv, env, dir, failed, platform, layer: layerPage }: Process,
) => {
  const { app, protocol, menu, openWindow } = parts;
  // Before anything is registered with Electron, so that window code whose files cannot be read throws in
  // the loader's call and the loader runs its copy, which registers it instead.
  const own = codeIn(dir);
  const preload = keptPreload(join(dir, preloadFile), join(app.getPath("userData"), "preload"));
  const layerPreload = keptPreload(
    join(dir, layerPreloadFile),
    join(app.getPath("userData"), "preload"),
  );
  if (own === undefined) throw new Error(`the window code in ${dir} cannot be read`);
  const home = homeFrom(argv, env, platform);
  // Set before ready: an accessory app shows no Dock icon and never takes the front, even at launch.
  const background = app.commandLine.hasSwitch("background");
  // One app writes the list of hosts. A second start gives it the home it was started for and quits, and the
  // first shows that home, coming to the front unless the second start asked for the background.
  // With no HOME in the environment, --home is the only way to name a home, so a home is given exactly when it can
  // be read from the arguments alone.
  const given = homeFrom(argv, {}, platform);
  const secondStart: SecondStart = {
    home: given._tag === "Home" ? given.dir : null,
    background,
  };
  if (!app.requestSingleInstanceLock(secondStart)) {
    app.quit();
    return Promise.resolve();
  }
  const handOver = Promise.withResolvers<(second: SecondStart) => Promise<void>>();
  app.on("second-instance", (_event, _argv, _cwd, data) => {
    const second = decodeSecondStart(data);
    if (Option.isSome(second)) void handOver.promise.then((act) => act(second.value));
  });
  // A standard, secure scheme gives the page an origin of its own, which OPFS and module workers
  // need; file:// pages have none.
  protocol.registerSchemesAsPrivileged([
    { scheme, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
  if (background && platform === "darwin") app.setActivationPolicy("accessory");
  app.on("window-all-closed", () => app.quit());
  // The page that did not load here is not tried again while its code stays what it was, or the app would
  // start over and over.
  const failedCode =
    failed === undefined || home._tag !== "Home" ? undefined : codeIn(desktopOf(home.dir, failed));
  let relaunching = false;
  const report = (error: unknown) => {
    if (!relaunching) throw error;
  };
  return app.whenReady().then(async () => {
    const file = join(app.getPath("userData"), "hosts.json");
    const userHome = env[platform === "win32" ? "USERPROFILE" : "HOME"] ?? homedir();
    const nameOf = (dir: string) => Effect.runPromise(hostNameOf(dir, userHome));
    const opening = await openingOf({
      argv,
      env,
      platform,
      relaunched: argv.includes(relaunchedFlag),
      file: await readHosts(file),
      picoInstalled: picoInstalledIn,
      nameOf,
    });
    const window = openWindow({
      show: false,
      width: 1024,
      height: 680,
      title: "pico",
      name: "main",
      windowStatePersistence: true,
      ...(hasOverlayTitleBar(platform)
        ? { titleBarStyle: "hidden", titleBarOverlay: true, trafficLightPosition: { x: 16, y: 14 } }
        : {}),
    });
    let shownOnce = false;
    let layer: ReturnType<typeof openLayer<W, V>> | undefined;
    const makeLayer = (): ReturnType<typeof openLayer<W, V>> => {
      const made = openLayer(parts.openLayerView, {
        window,
        preload: layerPreload,
        page: layerPage,
        platform,
        zoomOf: (key) => views.zoomOf(key),
        onKey,
        identify: (key, id) => {
          const decoded = Schema.decodeUnknownOption(HostId)(id);
          if (Option.isSome(decoded)) hosts.identify(key, decoded.value);
        },
        choose: (key) => {
          layer?.menu("close");
          hosts.switchTo(key);
        },
        menuClosed: () => views.focusShown(),
        relayout: () => views.refit(),
      });
      made.showHosts(shownHosts());
      return made;
    };
    const onKey = (key: HostKey) => {
      if (key._tag === "Menu") return layer?.menu(layer.isMenuOpen() ? "close" : "open");
      // The menu closes before the other page shows.
      layer?.menu("close");
      hosts.switchToPosition(key.position);
    };
    // Only the page of the home the loader used may have the app start again for other window code, as the
    // window code of any other home never runs.
    const views = openHostViews(parts, {
      window,
      preload,
      platform,
      startsAgain: (viewHome, code) =>
        home._tag === "Home" &&
        viewHome._tag === "Home" &&
        viewHome.dir === home.dir &&
        code !== undefined &&
        code !== own &&
        code !== failedCode,
      // The window code cannot replace itself, so the app starts again, with the same arguments and one more that
      // says so, and shows the host that was shown.
      relaunch: () => {
        if (relaunching) return;
        relaunching = true;
        app.relaunch({
          args: [...argv.slice(1).filter((arg) => arg !== relaunchedFlag), relaunchedFlag],
        });
        app.quit();
      },
      onKey,
      topOf: (key) => layer?.topOf(key) ?? 0,
      attach: (key, view) => {
        layer ??= makeLayer();
        layer.attach(key, view);
      },
      onShown: (key) => layer?.show(key),
      onZoom: (key) => layer?.zoomed(key),
      onReached: (key, viewHome) =>
        void serverEndpoint(launchOf(viewHome)).then((endpoint) => {
          if (endpoint !== undefined && layer !== undefined)
            layer.reached({ key, port: endpoint.port, token: endpoint.token });
        }),
      focusHeld: () => layer?.isMenuOpen() ?? false,
      // Shown once the page has painted, so no frame of the window's own white comes first.
      onPainted: () => {
        if (shownOnce) return;
        shownOnce = true;
        if (!background) window.show();
      },
    });
    const standard = homeFrom([], { ...env, PICO_HOME: undefined }, platform);
    const hosts = openHosts(
      opening,
      file,
      standard._tag === "Home" ? standard.dir : "",
      (host) => void views.show(host, { focus: true }).catch(report),
      nameOf,
    );
    const shownHosts = (): HostsShown => {
      const { list, failure, damaged } = hosts.state();
      return {
        hosts: list?.hosts.map(({ key, name, hostId }) => ({ key, name, hostId })) ?? [],
        current: list?.current ?? null,
        problem:
          damaged === undefined
            ? null
            : `pico could not read its hosts from ${typed(file)}: ${damaged}. Fix or delete it, then open pico again.`,
        saveFailure:
          failure === undefined
            ? null
            : `pico could not save its hosts to ${typed(file)}: ${failure}.`,
      };
    };
    hosts.subscribe(() => layer?.showHosts(shownHosts()));
    handOver.resolve(async ({ home: dir, background: quiet }) => {
      if (dir !== null) await hosts.joinHome(dir);
      if (quiet) return;
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    });
    // The menu's zoom, reload and developer tools act on the page on screen, whichever page has the focus.
    const actOnShownPage = (role: PageRole) => {
      const contents = views.shownContents();
      const key = views.shown();
      if (contents === undefined || key === undefined) return;
      switch (role) {
        case "zoomin":
          contents.setZoomLevel(contents.getZoomLevel() + 0.5);
          break;
        case "zoomout":
          contents.setZoomLevel(contents.getZoomLevel() - 0.5);
          break;
        case "resetzoom":
          contents.setZoomLevel(0);
          break;
        case "reload":
          contents.reload();
          break;
        case "forcereload":
          contents.reloadIgnoringCache();
          break;
        case "toggledevtools":
          contents.toggleDevTools();
          break;
      }
      layer?.zoomed(key);
    };
    // Electron's default menu holds Close Window on Command+W, which would close the window past a dialog
    // or with pico/keys-ui off. Its close item moves to Shift+Command+W and still closes the window.
    const base = menu.current();
    if (base !== null)
      menu.install(templateOf(base, () => window.close(), parts.focusedContents, actOnShownPage));
    // A first load answered with no content is the app starting again, not a failure.
    return views.show(opening.shown, { focus: false }).catch(report);
  });
};
