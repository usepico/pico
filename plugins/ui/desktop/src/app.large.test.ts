import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { picoHome, picoHomeAt, startServer } from "@usepico/ui-page/testing";
import { exists, occupy } from "../test/daemon.ts";
import { BuiltApp, envWith, openApp, type Window } from "../test/electron.ts";
import { promise, settled, statusOf } from "../test/layout-window.ts";
import { BarePage, daemonOf, putPage } from "../test/page.ts";

const launch = (args: ReadonlyArray<string>, options: { readonly userData?: string } = {}) =>
  Effect.gen(function* () {
    const dir = yield* BuiltApp;
    return yield* openApp(dir, {
      userData: options.userData ?? (yield* tempDir),
      args,
      env: envWith(yield* tempDir),
    });
  });

const withPage = <A extends { readonly home: string }, E, R>(made: Effect.Effect<A, E, R>) =>
  Effect.tap(made, ({ home }) => Effect.flatMap(BarePage, (page) => putPage(home, page, [])));

const bareHome = withPage(picoHome);

const startBare = (home: string, serverDir: string) =>
  Effect.flatMap(BarePage, ({ id }) =>
    startServer(home, serverDir, [daemonOf(Effect.succeed({ page: id, plugins: [] }))]),
  );

const seen = ({ page }: Window, text: string | RegExp, timeout = 5_000) =>
  Effect.promise(() => page.getByText(text, { exact: true }).waitFor({ timeout }));

const now = Clock.currentTimeMillis;

// Waits for text until five seconds after since, a time from now.
const seenWithin5s = (window: Window, text: string | RegExp, since: number) =>
  Effect.flatMap(now, (at) => seen(window, text, Math.max(1, since + 5_000 - at)));

const connectedWithin5s = (window: Window, since: number) =>
  Effect.flatMap(now, (at) =>
    settled(statusOf(window), (status) => status === "Connected").pipe(
      Effect.timeoutOrElse({
        duration: Math.max(1, since + 5_000 - at),
        orElse: () => Effect.die("not connected within 5 s"),
      }),
    ),
  );

layer(Layer.merge(BuiltApp.layer, BarePage.layer), {
  excludeTestServices: true,
  timeout: "2 minutes",
})("the desktop app in Electron", (it) => {
  it.effect(
    "shows no line within 5 s of launch, a line that says Disconnected and why within 5 s of pico/server stopping, and none again within 5 s of it starting on another port, by itself",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* bareHome;
        yield* Effect.gen(function* () {
          const first = yield* startBare(home, serverDir);
          const launched = yield* now;
          const window = yield* launch(["--home", home]);
          yield* connectedWithin5s(window, launched);

          const stopped = yield* now;
          yield* first.stop;
          yield* seenWithin5s(
            window,
            `Disconnected: pico/server is not running: ${serverDir}/server.json does not exist`,
            stopped,
          );

          yield* occupy(first.port);
          const restarted = yield* now;
          const second = yield* startBare(home, serverDir);
          expect(second.port).not.toBe(first.port);
          yield* connectedWithin5s(window, restarted);
          expect(yield* promise(() => window.page.locator("#root").textContent())).toBe("");
        }).pipe(Effect.scoped);
        expect(yield* exists(`${serverDir}/server.json`)).toBe(false);
      }),
    120_000,
  );

  it.effect(
    "says the device database could not open, rather than staying blank, when another window of the app holds it",
    () =>
      Effect.gen(function* () {
        const { home } = yield* bareHome;
        const first = yield* launch(["--home", home]);
        yield* Effect.promise(() => first.page.locator(".pico-bar").waitFor({ timeout: 15_000 }));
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
        const { home } = yield* bareHome;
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
        const { home, serverDir } = yield* bareHome;
        const launched = yield* now;
        const window = yield* launch(["--home", home]);
        yield* seenWithin5s(
          window,
          `Disconnected: pico/server is not running: ${serverDir}/server.json does not exist`,
          launched,
        );
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "keeps the connection line hidden for its first second without a connection and shows it then",
    () =>
      Effect.gen(function* () {
        const { home } = yield* bareHome;
        const window = yield* launch(["--home", home]);
        const line = window.page.locator("#root .pico-connection-line");
        yield* Effect.promise(() => line.waitFor({ state: "attached" }));
        // The line's own animation held at 0.5 s and at 1 s, so the check does not depend on timing.
        const visibleAt = (ms: number) =>
          Effect.promise(() =>
            line.evaluate((element, at) => {
              const [animation] = element.getAnimations();
              animation?.pause();
              if (animation !== undefined) animation.currentTime = at;
              return getComputedStyle(element).visibility;
            }, ms),
          );
        expect([yield* visibleAt(500), yield* visibleAt(1_000)]).toStrictEqual([
          "hidden",
          "visible",
        ]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "with neither --home nor PICO_HOME, connects to the pico/server of .pico-next in the user's home directory",
    () =>
      Effect.gen(function* () {
        const userDir = yield* tempDir;
        const { home, serverDir } = yield* withPage(picoHomeAt(`${userDir}/.pico-next`));
        yield* startBare(home, serverDir);
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: [],
          env: envWith(userDir),
        });
        yield* connectedWithin5s(window, yield* now);
      }).pipe(Effect.scoped),
    120_000,
  );
});
