import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { tempDir } from "@usepico/kernel/testing";
import { exists, occupy, picoHome, picoHomeAt, startServer } from "../test/daemon.ts";
import { BuiltApp, BuiltRootsApp, envWith, openApp, quit, type Window } from "../test/electron.ts";
import { agentAt, Fixtures } from "../test/plugins.ts";
import type { Layers } from "../test/roots-page.ts";

const launch = (args: ReadonlyArray<string>, options: { readonly userData?: string } = {}) =>
  Effect.gen(function* () {
    const dir = yield* BuiltApp;
    return yield* openApp(dir, {
      userData: options.userData ?? (yield* tempDir),
      args,
      env: envWith(yield* tempDir),
    });
  });

const seen = ({ page }: Window, text: string | RegExp, timeout = 5_000) =>
  Effect.promise(() => page.getByText(text, { exact: true }).waitFor({ timeout }));

const now = Clock.currentTimeMillis;

// Waits for text until five seconds after since, a time from now.
const seenWithin5s = (window: Window, text: string | RegExp, since: number) =>
  Effect.flatMap(now, (at) => seen(window, text, Math.max(1, since + 5_000 - at)));

const statusOf = ({ page }: Window) => Effect.promise(() => page.getByRole("status").innerText());

const inPlugins = ({ page }: Window) => page.locator("#plugins");

const roots = (window: Window) => inPlugins(window).locator(":scope > div");

const todoList = (window: Window) => inPlugins(window).getByRole("region", { name: "Todos" });

const addInWindow = ({ page }: Window, text: string) =>
  Effect.promise(async () => {
    await page.getByRole("textbox", { name: "New todo" }).first().fill(text);
    await page.getByRole("button", { name: "Add" }).first().click();
  });

// What test/roots-page.ts counted of the plugin layers the window built and closed.
const layersOf = ({ page }: Window) =>
  Effect.promise((): Promise<Layers> =>
    page.evaluate(() => (globalThis as unknown as { layers: Layers }).layers),
  );

const todosShown = (window: Window) =>
  Effect.promise(() => todoList(window).first().getByRole("listitem").allInnerTexts());

layer(Layer.mergeAll(BuiltApp.layer, BuiltRootsApp.layer, Fixtures.layer), {
  excludeTestServices: true,
  timeout: "2 minutes",
})("the desktop app in Electron", (it) => {
  it.effect(
    "shows Connected within 5 s of launch, Disconnected within 5 s of pico/server stopping, and Connected again within 5 s of it starting on another port, by itself",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        yield* Effect.gen(function* () {
          const first = yield* startServer(home, serverDir);
          const launched = yield* now;
          const window = yield* launch(["--home", home]);
          yield* seenWithin5s(window, "Connected", launched);

          const stopped = yield* now;
          yield* first.stop;
          yield* seenWithin5s(window, "Disconnected", stopped);
          yield* seen(
            window,
            `pico/server is not running: ${serverDir}/server.json does not exist`,
          );

          yield* occupy(first.port);
          const restarted = yield* now;
          const second = yield* startServer(home, serverDir);
          expect(second.port).not.toBe(first.port);
          yield* seenWithin5s(window, `pico/server on port ${second.port}`, restarted);
          expect(yield* statusOf(window)).toBe("Connected");
        }).pipe(Effect.scoped);
        expect(yield* exists(`${serverDir}/server.json`)).toBe(false);
      }),
    120_000,
  );

  it.effect(
    "keeps a probe written to the device database across a quit and a relaunch",
    () =>
      Effect.gen(function* () {
        const userData = yield* tempDir;
        const { home } = yield* picoHome;
        const first = yield* launch(["--home", home], { userData });
        yield* seen(first, "probe: not set", 15_000);
        yield* Effect.promise(() =>
          first.page.getByRole("button", { name: "Write a new probe" }).click(),
        );
        yield* seen(first, /^probe: [0-9a-f]{8}$/u);
        const written = yield* Effect.promise(() => first.page.getByText(/^probe: /u).innerText());
        yield* quit(first);

        const second = yield* launch(["--home", home], { userData });
        yield* seen(second, written, 15_000);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "says the device database could not open, rather than staying blank, when another window of the app holds it",
    () =>
      Effect.gen(function* () {
        const { home } = yield* picoHome;
        const first = yield* launch(["--home", home]);
        yield* seen(first, "probe: not set", 15_000);
        const [second] = yield* Effect.promise(() =>
          Promise.all([
            first.app.waitForEvent("window"),
            first.app.evaluate(({ BrowserWindow }, url) => {
              void new BrowserWindow({ show: false }).loadURL(url);
            }, first.page.url()),
          ]),
        );
        yield* Effect.promise(() =>
          second
            .getByText(
              /^pico could not start: .*the device database could not open: NoModificationAllowedError/u,
            )
            .waitFor({ timeout: 15_000 }),
        );
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "names itself @usepico/ui-desktop, so a launch without --user-data-dir keeps its data apart from other Electron apps",
    () =>
      Effect.gen(function* () {
        const { home } = yield* picoHome;
        const window = yield* launch(["--home", home]);
        expect(yield* Effect.promise(() => window.app.evaluate(({ app }) => app.getName()))).toBe(
          "@usepico/ui-desktop",
        );
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "opens with a home whose pico/server is not running and says so within 5 s",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const launched = yield* now;
        const window = yield* launch(["--home", home]);
        yield* seenWithin5s(window, "Disconnected", launched);
        yield* seen(window, `pico/server is not running: ${serverDir}/server.json does not exist`);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "with neither --home nor PICO_HOME, connects to the pico/server of .pico-next in the user's home directory",
    () =>
      Effect.gen(function* () {
        const userDir = yield* tempDir;
        const { home, serverDir } = yield* picoHomeAt(`${userDir}/.pico-next`);
        const server = yield* startServer(home, serverDir);
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: [],
          env: envWith(userDir),
        });
        yield* seen(window, `pico/server on port ${server.port}`);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "shows each Feature a plugin lists in its tabs with the daemon's data, sees an add from the window and one from an agent within 2 s, and names a plugin whose ui module is not valid",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo, badUi } = yield* Fixtures;
        const server = yield* startServer(home, serverDir, [ui, todo, badUi]);
        const agent = yield* agentAt(server);
        const window = yield* launch(["--home", home]);
        const plugins = inPlugins(window);
        yield* seen(window, "Connected", 15_000);
        yield* Effect.promise(() =>
          plugins.getByRole("region", { name: "Todos" }).waitFor({ timeout: 15_000 }),
        );
        yield* seen(
          window,
          "the ui module of acme/bad-ui does not provide an export named 'layer' and exports 'tabs' that are not all Features",
        );
        expect(yield* Effect.promise(() => roots(window).count())).toBe(2);

        const typed = yield* now;
        yield* Effect.promise(async () => {
          await window.page.getByRole("textbox", { name: "New todo" }).fill("buy milk");
          await window.page.getByRole("button", { name: "Add" }).click();
        });
        yield* seen(window, "buy milk", Math.max(1, typed + 2_000 - (yield* now)));
        expect(yield* agent.todos).toStrictEqual(Option.some([{ id: "1", text: "buy milk" }]));

        const added = yield* now;
        yield* agent.add("from agent");
        yield* seen(window, "from agent", Math.max(1, added + 2_000 - (yield* now)));
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "shows two roots of the same Feature from one plugin layer and one daemon subscription, an error naming the Feature in a root whose props do not decode, and that no plugin provides a Feature no plugin has, and closes the layer of a plugin that leaves only after its roots are gone",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo, badUi } = yield* Fixtures;
        const server = yield* startServer(home, serverDir, [ui, todo, badUi]);
        const agent = yield* agentAt(server);
        const window = yield* openApp(yield* BuiltRootsApp, {
          userData: yield* tempDir,
          args: ["--home", home],
          env: envWith(yield* tempDir),
        });
        yield* seen(window, "no plugin provides pico/nobody/x", 15_000);
        yield* seen(window, 'invalid props for acme/todo/item: Missing key at ["id"]');
        yield* Effect.promise(() => todoList(window).nth(1).waitFor({ timeout: 15_000 }));
        expect(yield* Effect.promise(() => roots(window).count())).toBe(5);

        yield* addInWindow(window, "buy milk");
        yield* Effect.promise(() =>
          todoList(window).nth(1).getByText("buy milk").waitFor({ timeout: 2_000 }),
        );
        yield* agent.add("from agent");
        yield* Effect.promise(() =>
          todoList(window).nth(1).getByText("from agent").waitFor({ timeout: 2_000 }),
        );
        expect(yield* todosShown(window)).toStrictEqual(["buy milk", "from agent"]);
        expect(yield* agent.subscriptions).toStrictEqual({ _tag: "Success", output: 1 });
        expect(yield* layersOf(window)).toStrictEqual({ builds: 1, todoListsAtClose: [] });

        yield* server.stop;
        yield* seen(window, "Disconnected");
        yield* startServer(home, serverDir, [ui, badUi]);
        yield* Effect.promise(() =>
          todoList(window).first().waitFor({ state: "detached", timeout: 15_000 }),
        );
        yield* Effect.promise(() =>
          window.page.waitForFunction(
            () =>
              (globalThis as unknown as { layers: Layers }).layers.todoListsAtClose.length === 1,
          ),
        );
        expect(yield* layersOf(window)).toStrictEqual({ builds: 1, todoListsAtClose: [0] });
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "drops the roots of a plugin that is no longer on after pico/server restarts without it",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo, badUi } = yield* Fixtures;
        const first = yield* startServer(home, serverDir, [ui, todo, badUi]);
        const window = yield* launch(["--home", home]);
        yield* Effect.promise(() => todoList(window).waitFor({ timeout: 15_000 }));
        expect(yield* Effect.promise(() => roots(window).count())).toBe(2);

        yield* first.stop;
        yield* seen(window, "Disconnected");
        const second = yield* startServer(home, serverDir, [ui, badUi]);
        yield* seen(window, `pico/server on port ${second.port}`, 5_000);
        yield* Effect.promise(() =>
          todoList(window).waitFor({ state: "detached", timeout: 5_000 }),
        );
        expect(yield* Effect.promise(() => roots(window).count())).toBe(1);
        yield* seen(
          window,
          "the ui module of acme/bad-ui does not provide an export named 'layer' and exports 'tabs' that are not all Features",
        );
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "opened while pico/server is down, shows the plugins and todos it showed last from the device database, and the daemon's todos once it is back",
    () =>
      Effect.gen(function* () {
        const userData = yield* tempDir;
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        yield* Effect.gen(function* () {
          const server = yield* startServer(home, serverDir, [ui, todo]);
          const agent = yield* agentAt(server);
          yield* agent.add("buy milk");
          yield* agent.add("from agent");
          const first = yield* launch(["--home", home], { userData });
          yield* Effect.promise(() =>
            todoList(first).getByText("from agent").waitFor({ timeout: 15_000 }),
          );
          // QueryPersistence writes a changed answer to the device database within a second.
          yield* Effect.sleep("1500 millis");
          yield* quit(first);
        }).pipe(Effect.scoped);

        const second = yield* launch(["--home", home], { userData });
        yield* seen(second, "Disconnected", 15_000);
        yield* Effect.promise(() =>
          todoList(second).getByText("from agent").waitFor({ timeout: 15_000 }),
        );
        expect(yield* todosShown(second)).toStrictEqual(["buy milk", "from agent"]);

        const server = yield* startServer(home, serverDir, [ui, todo]);
        const agent = yield* agentAt(server);
        yield* agent.add("after the restart");
        yield* Effect.promise(() =>
          todoList(second).getByText("after the restart").waitFor({ timeout: 5_000 }),
        );
        expect(yield* todosShown(second)).toStrictEqual(["after the restart"]);
      }).pipe(Effect.scoped),
    120_000,
  );
});
