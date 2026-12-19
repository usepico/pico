import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { afterEach, expect, it } from "vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as Electron from "electron";
import { channels, contentSecurityPolicy, type ElectronParts, start } from "@usepico/desktop/main";

const files = <A>(use: (fs: FileSystem.FileSystem) => Effect.Effect<A, unknown>) =>
  Effect.runPromise(FileSystem.FileSystem.use(use).pipe(Effect.provide(NodeFileSystem.layer)));

const dirs: Array<string> = [];
afterEach(() =>
  files((fs) =>
    Effect.forEach(dirs.splice(0), (dir) => fs.remove(dir, { recursive: true }), { discard: true }),
  ),
);

// Electron's app, ipcMain and BrowserWindow as far as the main process uses them.
const fakeElectron = (switches: Readonly<Record<string, string>> = {}, userHome = "/users/me") => {
  const paths = new Map<string, string>([
    ["home", userHome],
    // A directory that does not exist, so a test that names no --user-data-dir writes nothing.
    ["userData", "/nonexistent/user-data"],
  ]);
  const handlers = new Map<string, Parameters<ElectronParts["ipcMain"]["handle"]>[1]>();
  const listeners = new Map<string, () => void>();
  const windows: Array<{
    readonly options: Electron.BrowserWindowConstructorOptions;
    loaded?: string;
    navigation?: (event: { preventDefault(): void }) => void;
    opener?: () => { readonly action: "deny" };
  }> = [];
  const menus: Array<ReadonlyArray<Electron.MenuItemConstructorOptions>> = [];
  let quit = false;
  // What the app was told, in order, with "ready" where whenReady resolved.
  const events: Array<string> = [];
  const parts: ElectronParts = {
    app: {
      commandLine: {
        getSwitchValue: (name) => switches[name] ?? "",
        hasSwitch: (name) => name in switches,
      },
      setActivationPolicy: (policy) => void events.push(`policy ${policy}`),
      getPath: (name) => paths.get(name) ?? "",
      setPath: (name, path) => void paths.set(name, path),
      whenReady: () => Promise.resolve().then(() => void events.push("ready")),
      on: (event, listener) => void listeners.set(event, listener),
      quit: () => {
        quit = true;
      },
    },
    ipcMain: {
      handle: (channel, handler) => {
        if (handlers.has(channel))
          throw new Error(`Attempted to register a second handler for '${channel}'`);
        handlers.set(channel, handler);
      },
    },
    openWindow: (options) => {
      const window: (typeof windows)[number] = { options };
      windows.push(window);
      return {
        loadFile: async (path) => {
          window.loaded = path;
        },
        webContents: {
          on: (_event, listener) => {
            window.navigation = listener;
          },
          setWindowOpenHandler: (handler) => {
            window.opener = handler;
          },
        },
      };
    },
    setApplicationMenu: (template) => void menus.push(template),
  };
  const ask = (channel: string, ...args: ReadonlyArray<unknown>) => {
    const handler = handlers.get(channel);
    if (handler === undefined) throw new Error(`nothing handles ${channel}`);
    // Electron answers the window with a structured clone, which keeps no class instance.
    return Promise.resolve()
      .then(() => handler({} as Electron.IpcMainInvokeEvent, ...args))
      .then((answer) => structuredClone(answer));
  };
  return { parts, paths, windows, menus, ask, listeners, events, quitted: () => quit };
};

const empty = async () => {
  const dir = await files((fs) => fs.makeTempDirectory({ prefix: "desktop-main-" }));
  dirs.push(dir);
  return dir;
};

it("opens one sandboxed, isolated window without Node, which loads the built page and navigates nowhere", async () => {
  const electron = fakeElectron();
  await start(electron.parts, {
    argv: [],
    env: { PICO_HOME: await empty() },
    dir: "/app",
    platform: "darwin",
  });
  expect(electron.windows).toHaveLength(1);
  const [window] = electron.windows;
  expect(window?.options.webPreferences).toStrictEqual({
    preload: "/app/preload.cjs",
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    spellcheck: false,
  });
  expect(window?.loaded).toBe("/app/index.html");
  let prevented = false;
  window?.navigation?.({ preventDefault: () => void (prevented = true) });
  expect(prevented).toBe(true);
  expect(window?.opener?.()).toStrictEqual({ action: "deny" });
});

it("with --background, opens its window hidden and, on macOS, becomes an accessory app before it is ready, so it never takes the front", async () => {
  const PICO_HOME = await empty();
  const background = fakeElectron({ background: "" });
  await start(background.parts, { argv: [], env: { PICO_HOME }, dir: "/app", platform: "darwin" });
  expect(background.events).toStrictEqual(["policy accessory", "ready"]);
  expect(background.windows.map((window) => window.options.show)).toStrictEqual([false]);

  const linux = fakeElectron({ background: "" });
  await start(linux.parts, { argv: [], env: { PICO_HOME }, dir: "/app", platform: "linux" });
  expect(linux.events).toStrictEqual(["ready"]);
  expect(linux.windows.map((window) => window.options.show)).toStrictEqual([false]);

  const foreground = fakeElectron();
  await start(foreground.parts, { argv: [], env: { PICO_HOME }, dir: "/app", platform: "darwin" });
  expect(foreground.events).toStrictEqual(["ready"]);
  expect(foreground.windows.map((window) => window.options.show)).toStrictEqual([true]);
});

// The accelerator Electron 45 gives each role that names none, as its default macOS menu shows.
const roleKeys: Readonly<Record<string, string>> = {
  hide: "Command+H",
  hideOthers: "Command+Alt+H",
  quit: "CommandOrControl+Q",
  close: "CommandOrControl+W",
  undo: "CommandOrControl+Z",
  redo: "Shift+CommandOrControl+Z",
  cut: "CommandOrControl+X",
  copy: "CommandOrControl+C",
  paste: "CommandOrControl+V",
  selectAll: "CommandOrControl+A",
  reload: "CmdOrCtrl+R",
  toggleDevTools: "Alt+Command+I",
  minimize: "CommandOrControl+M",
};

// An accelerator as the set of keys it holds on macOS, where CommandOrControl is Command.
const chord = (accelerator: string) =>
  accelerator
    .split("+")
    .map((key) =>
      ["CommandOrControl", "CmdOrCtrl", "Command", "Cmd"].includes(key) ? "Command" : key,
    )
    .toSorted()
    .join("+");

const shortcuts = (items: ReadonlyArray<Electron.MenuItemConstructorOptions>): Array<string> =>
  items.flatMap((item) => {
    const own = item.accelerator ?? (item.role === undefined ? undefined : roleKeys[item.role]);
    const inner = Array.isArray(item.submenu) ? shortcuts(item.submenu) : [];
    return own === undefined ? inner : [chord(String(own)), ...inner];
  });

it("sets a menu that leaves the page ⌘W, ⌘T, ⌘K, ⌃Tab, ⌃⇧Tab and ⌥1 to ⌥9, closes the window on ⇧⌘W, and keeps the edit keys", async () => {
  const PICO_HOME = await empty();
  for (const platform of ["darwin", "linux"] as const) {
    const electron = fakeElectron();
    await start(electron.parts, { argv: [], env: { PICO_HOME }, dir: "/app", platform });
    expect(electron.menus).toHaveLength(1);
    const keys = shortcuts(electron.menus[0] ?? []);
    const page = ["Command+W", "Command+T", "Command+K", "Control+Tab", "Control+Shift+Tab"];
    for (const digit of "123456789") page.push(`Alt+${digit}`);
    for (const key of page) expect(keys, platform).not.toContain(chord(key));
    for (const key of ["Shift+Command+W", "Command+C", "Command+V", "Command+X", "Command+A"])
      expect(keys, platform).toContain(chord(key));
  }
});

it("keeps its data in the directory --user-data-dir names, made absolute", async () => {
  const electron = fakeElectron({ "user-data-dir": "relative/data" });
  await start(electron.parts, {
    argv: [],
    env: { PICO_HOME: await empty() },
    dir: "/app",
    platform: "darwin",
  });
  expect(electron.paths.get("userData")).toBe(`${process.cwd()}/relative/data`);
});

it("answers the window why it cannot connect: no server.json in the home --home names, or bad arguments", async () => {
  const home = await empty();
  const electron = fakeElectron();
  await start(electron.parts, {
    argv: ["--home", home],
    env: { PICO_HOME: "/elsewhere" },
    dir: "/app",
    platform: "darwin",
  });
  expect(await electron.ask(channels.connection)).toStrictEqual({
    _tag: "Unreachable",
    problem: `pico/server is not running: ${home}/data/@usepico/server/server.json does not exist`,
  });
  const twice = fakeElectron();
  await start(twice.parts, {
    argv: ["--home", home, "--home", home],
    env: {},
    dir: "/app",
    platform: "darwin",
  });
  expect(await twice.ask(channels.connection)).toStrictEqual({
    _tag: "Unreachable",
    problem: "option '--home' cannot be given twice",
  });
});

it("quits once its window closes", async () => {
  const electron = fakeElectron();
  await start(electron.parts, {
    argv: [],
    env: { PICO_HOME: await empty() },
    dir: "/app",
    platform: "darwin",
  });
  electron.listeners.get("window-all-closed")?.();
  expect(electron.quitted()).toBe(true);
});

const token = "Ol9sdx3RmZ0bXAG9P8u2a1kZtUhq2c3Vl7bMYkC7f0w";
const serverFile = (home: string) => `${home}/data/@usepico/server/server.json`;
const notRunning = (home: string) => ({
  _tag: "Unreachable",
  problem: `pico/server is not running: ${serverFile(home)} does not exist`,
});

const connectionFor = async (
  argv: ReadonlyArray<string>,
  env: Record<string, string>,
  userHome = "/users/me",
) => {
  const electron = fakeElectron({}, userHome);
  await start(electron.parts, { argv, env, dir: "/app", platform: "darwin" });
  return electron.ask(channels.connection);
};

it("finds the home in --home <dir> or --home=<dir>, else PICO_HOME, else ~/.pico-next, as the pico launcher does", async () => {
  const [a, b, env, user] = await Promise.all([empty(), empty(), empty(), empty()]);
  expect(await connectionFor(["--home", a], { PICO_HOME: env })).toStrictEqual(notRunning(a));
  expect(await connectionFor(["app", `--home=${b}`], { PICO_HOME: env })).toStrictEqual(
    notRunning(b),
  );
  expect(await connectionFor(["--", "--home", a], { PICO_HOME: env })).toStrictEqual(
    notRunning(env),
  );
  expect(await connectionFor([], { PICO_HOME: "" }, user)).toStrictEqual(
    notRunning(`${user}/.pico-next`),
  );
});

it.each([
  [["--home", "/a", "--home=/b"], "option '--home' cannot be given twice"],
  [["--home"], "option '--home' requires an argument"],
  [["--home", "--user-data-dir=/tmp/x"], "option '--home' requires an argument"],
  [["--home="], "option '--home' requires an argument"],
])("refuses the arguments %j: %s", async (argv, problem) => {
  expect(await connectionFor(argv, {})).toStrictEqual({ _tag: "Unreachable", problem });
});

it("answers the window the endpoint in pico/server's server.json, or that the file is damaged", async () => {
  const home = await empty();
  await files((fs) => fs.makeDirectory(`${home}/data/@usepico/server`, { recursive: true }));
  await files((fs) => fs.writeFileString(serverFile(home), `{"port":4321,"token":"${token}"}`));
  expect(await connectionFor(["--home", home], {})).toStrictEqual({
    _tag: "Endpoint",
    endpoint: { port: 4321, token },
  });
  await files((fs) => fs.writeFileString(serverFile(home), "{"));
  expect(await connectionFor(["--home", home], {})).toStrictEqual({
    _tag: "Unreachable",
    problem: `cannot reach pico/server: ${serverFile(home)} is damaged (it is not JSON)`,
  });
});

it("explains a websocket the window could not open by asking its port: nothing listens there", async () => {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
  const { port } = server;
  await server.stop(true);
  const electron = fakeElectron();
  await start(electron.parts, {
    argv: [],
    env: { PICO_HOME: await empty() },
    dir: "/app",
    platform: "darwin",
  });
  expect(await electron.ask(channels.unopened, { port, token })).toStrictEqual({
    _tag: "NothingListens",
    port,
  });
});

it("tells the window a port took the connection but never answered, as JSON that survives IPC", async () => {
  // A port that takes the connection and never answers, as a frozen pico/server does.
  const frozen = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data: () => undefined },
  });
  try {
    const electron = fakeElectron();
    await start(electron.parts, {
      argv: [],
      env: { PICO_HOME: await empty() },
      dir: "/app",
      platform: "darwin",
    });
    expect(await electron.ask(channels.unopened, { port: frozen.port, token })).toStrictEqual({
      _tag: "NoAnswer",
      port: frozen.port,
      after: { _tag: "Millis", value: 10_000 },
    });
  } finally {
    frozen.stop(true);
  }
}, 20_000);

it("lets the window run its own scripts, load nothing remote, and reach only websockets on this machine", () => {
  const directives = Object.fromEntries(
    contentSecurityPolicy.split("; ").map((directive) => {
      const [name, ...sources] = directive.split(" ");
      return [name, sources];
    }),
  );
  expect(directives).toStrictEqual({
    "default-src": ["'none'"],
    "script-src": ["'self'"],
    "style-src": ["'unsafe-inline'"],
    "connect-src": ["ws://127.0.0.1:*"],
  });
});
