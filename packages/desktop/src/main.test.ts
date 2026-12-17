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
  const paths = new Map<string, string>([["home", userHome]]);
  const handlers = new Map<string, Parameters<ElectronParts["ipcMain"]["handle"]>[1]>();
  const listeners = new Map<string, () => void>();
  const windows: Array<{
    readonly options: Electron.BrowserWindowConstructorOptions;
    loaded?: string;
    navigation?: (event: { preventDefault(): void }) => void;
    opener?: () => { readonly action: "deny" };
  }> = [];
  let quit = false;
  const parts: ElectronParts = {
    app: {
      commandLine: { getSwitchValue: (name) => switches[name] ?? "" },
      getPath: (name) => paths.get(name) ?? "",
      setPath: (name, path) => void paths.set(name, path),
      whenReady: () => Promise.resolve(),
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
  };
  const ask = (channel: string, ...args: ReadonlyArray<unknown>) => {
    const handler = handlers.get(channel);
    if (handler === undefined) throw new Error(`nothing handles ${channel}`);
    return handler({} as Electron.IpcMainInvokeEvent, ...args);
  };
  return { parts, paths, windows, ask, listeners, quitted: () => quit };
};

const empty = async () => {
  const dir = await files((fs) => fs.makeTempDirectory({ prefix: "desktop-main-" }));
  dirs.push(dir);
  return dir;
};

it("opens one sandboxed, isolated window without Node, which loads the built page and navigates nowhere", async () => {
  const electron = fakeElectron();
  await start(electron.parts, { argv: [], env: { PICO_HOME: await empty() }, dir: "/app" });
  expect(electron.windows).toHaveLength(1);
  const [window] = electron.windows;
  expect(window?.options.webPreferences).toStrictEqual({
    preload: "/app/preload.cjs",
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
  });
  expect(window?.loaded).toBe("/app/index.html");
  let prevented = false;
  window?.navigation?.({ preventDefault: () => void (prevented = true) });
  expect(prevented).toBe(true);
  expect(window?.opener?.()).toStrictEqual({ action: "deny" });
});

it("keeps its data in the directory --user-data-dir names, made absolute", async () => {
  const electron = fakeElectron({ "user-data-dir": "relative/data" });
  await start(electron.parts, { argv: [], env: { PICO_HOME: await empty() }, dir: "/app" });
  expect(electron.paths.get("userData")).toBe(`${process.cwd()}/relative/data`);
});

it("answers the window why it cannot connect: no server.json in the home --home names, or bad arguments", async () => {
  const home = await empty();
  const electron = fakeElectron();
  await start(electron.parts, {
    argv: ["--home", home],
    env: { PICO_HOME: "/elsewhere" },
    dir: "/app",
  });
  expect(await electron.ask(channels.connection)).toStrictEqual({
    _tag: "Unreachable",
    problem: `pico/server is not running: ${home}/data/@usepico/server/server.json does not exist`,
  });
  const twice = fakeElectron();
  await start(twice.parts, { argv: ["--home", home, "--home", home], env: {}, dir: "/app" });
  expect(await twice.ask(channels.connection)).toStrictEqual({
    _tag: "Unreachable",
    problem: "option '--home' cannot be given twice",
  });
});

it("quits once its window closes", async () => {
  const electron = fakeElectron();
  await start(electron.parts, { argv: [], env: { PICO_HOME: await empty() }, dir: "/app" });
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
  await start(electron.parts, { argv, env, dir: "/app" });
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
  await start(electron.parts, { argv: [], env: { PICO_HOME: await empty() }, dir: "/app" });
  expect(await electron.ask(channels.unopened, { port, token })).toStrictEqual({
    _tag: "NothingListens",
    port,
  });
});

it("lets the window run its own scripts and device code, load nothing remote, and reach only websockets on this machine", () => {
  const directives = Object.fromEntries(
    contentSecurityPolicy.split("; ").map((directive) => {
      const [name, ...sources] = directive.split(" ");
      return [name, sources];
    }),
  );
  expect(directives).toStrictEqual({
    "default-src": ["'none'"],
    "script-src": ["'self'", "'unsafe-eval'"],
    "style-src": ["'unsafe-inline'"],
    "img-src": ["data:"],
    "connect-src": ["ws://127.0.0.1:*"],
  });
});
