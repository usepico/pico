import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";
import { picoHome, startServer } from "../test/daemon.ts";
import { BuiltApp, openApp, quit, type Window } from "../test/electron.ts";

// The environment without PICO_HOME, so the app learns its home only from the arguments a test gives.
const env = Object.fromEntries(
  Object.entries(process.env).flatMap(([name, value]) =>
    name === "PICO_HOME" || value === undefined ? [] : [[name, value]],
  ),
);

const seen = ({ page }: Window, text: string | RegExp, timeout = 5_000) =>
  Effect.promise(() => page.getByText(text, { exact: true }).waitFor({ timeout }));

const statusOf = ({ page }: Window) => Effect.promise(() => page.getByRole("status").innerText());

layer(BuiltApp.layer, { excludeTestServices: true, timeout: "2 minutes" })(
  "the desktop app in Electron",
  (it) => {
    it.effect(
      "shows Connected within 5 s, Disconnected within 5 s of pico/server stopping, and Connected again by itself when it comes back",
      () =>
        Effect.gen(function* () {
          const dir = yield* BuiltApp;
          const { home, serverDir } = yield* picoHome;
          const first = yield* startServer(home, serverDir);
          const window = yield* openApp(dir, {
            userData: yield* tempDir,
            args: ["--home", home],
            env,
          });
          yield* seen(window, "Connected");

          yield* first.stop;
          yield* seen(window, "Disconnected");
          yield* seen(
            window,
            `pico/server is not running: ${serverDir}/server.json does not exist`,
          );

          yield* startServer(home, serverDir);
          yield* seen(window, "Connected");
          expect(yield* statusOf(window)).toBe("Connected");
        }).pipe(Effect.scoped),
      120_000,
    );

    it.effect(
      "keeps a probe written to the device database across a quit and a relaunch",
      () =>
        Effect.gen(function* () {
          const dir = yield* BuiltApp;
          const userData = yield* tempDir;
          const { home } = yield* picoHome;
          const options = { userData, args: ["--home", home], env };
          const first = yield* openApp(dir, options);
          yield* seen(first, "probe: not set", 15_000);
          yield* Effect.promise(() =>
            first.page.getByRole("button", { name: "Write a new probe" }).click(),
          );
          yield* seen(first, /^probe: [0-9a-f]{8}$/u);
          const written = yield* Effect.promise(() =>
            first.page.getByText(/^probe: /u).innerText(),
          );
          yield* quit(first);

          const second = yield* openApp(dir, options);
          yield* seen(second, written, 15_000);
        }).pipe(Effect.scoped),
      120_000,
    );

    it.effect(
      "opens with no home given and says why it cannot connect",
      () =>
        Effect.gen(function* () {
          const window = yield* openApp(yield* BuiltApp, {
            userData: yield* tempDir,
            args: [],
            env,
          });
          yield* seen(window, "Disconnected");
          yield* seen(window, "could not find a home: pass --home <dir> or set PICO_HOME");
        }).pipe(Effect.scoped),
      120_000,
    );
  },
);
