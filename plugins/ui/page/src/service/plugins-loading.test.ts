import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { naming } from "@acme/naming";
import { UiApi } from "@usepico/ui/api";
import type { Plugin } from "@usepico/ui-page/front-end";
import { planRoot } from "@usepico/ui-page/roots";
import { picoHome, startServer, writeFile } from "@usepico/ui-page/testing";
import {
  bundles,
  deviceStore,
  loaded,
  notesText,
  pluginsWith,
  problems,
  settled,
  sha256Of,
  textA,
  uiModule,
  withUi,
} from "../../test/plugins.ts";

describe("the window while it loads its plugins", () => {
  it.effect("loads all listed plugins at once", () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      yield* writeFile(`${home}/todo.js`, textA);
      yield* writeFile(`${home}/notes.js`, notesText);
      yield* startServer(home, serverDir, [
        withUi,
        naming("todo", `${home}/todo.js`),
        naming("notes", `${home}/notes.js`),
      ]);
      const served = bundles([textA]);
      const both = yield* Deferred.make<void>();
      const { first } = yield* pluginsWith(serverDir, yield* deviceStore, (text) =>
        Effect.gen(function* () {
          const exports = yield* served.importBundle(text);
          if (served.imported.length === 2) yield* Deferred.succeed(both, undefined);
          yield* Deferred.await(both);
          return exports;
        }),
      );
      expect(problems(yield* first)).toStrictEqual(["Loaded", "Loaded"]);
    }).pipe(Effect.scoped),
  );

  const ends: Array<Effect.Effect<unknown>> = [];
  const stuck = {
    "whose module never finishes loading": {
      importBundle: () => Effect.never,
      module: undefined,
    },
    "whose layer never finishes building": {
      importBundle: undefined,
      module: uiModule("acme/notes", Layer.effectDiscard(Effect.never)),
    },
    "whose layer never finishes acquiring what it needs": {
      importBundle: undefined,
      module: uiModule(
        "acme/notes",
        Layer.effectDiscard(
          // Nothing interrupts an acquisition, so the test's end lets go of it.
          Effect.gen(function* () {
            const held = yield* Deferred.make<void>();
            ends.push(Deferred.succeed(held, undefined));
            yield* Effect.acquireRelease(Deferred.await(held), () => Effect.void);
          }),
        ),
      ),
    },
  } as const;

  it.effect.each(Object.keys(stuck) as Array<keyof typeof stuck>)(
    "shows the other plugins half a second later, once and for all, beside a plugin %s, names that one after 10 seconds, and runs its next version as soon as it is listed",
    (what) =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        yield* writeFile(`${home}/todo.js`, textA);
        yield* writeFile(`${home}/notes.js`, notesText);
        const listed = [
          withUi,
          naming("notes", `${home}/notes.js`),
          naming("todo", `${home}/todo.js`),
        ];
        const server = yield* startServer(home, serverDir, listed);
        const { importBundle, module } = stuck[what];
        const fixed = "// acme/notes, fixed\n";
        const served = bundles([textA], {
          [fixed]: uiModule("acme/notes", Layer.empty),
          ...(module === undefined ? {} : { [notesText]: module }),
        });
        const window = yield* pluginsWith(serverDir, yield* deviceStore, (text) =>
          text === notesText && importBundle !== undefined
            ? importBundle()
            : served.importBundle(text),
        );
        yield* Effect.addFinalizer(() => Effect.all(ends.splice(0)));
        const lists: Array<ReadonlyArray<Plugin>> = [];
        yield* window.plugins.pipe(
          Stream.runForEach((list) => Effect.sync(() => lists.push(list))),
          Effect.forkScoped,
        );
        const said = () => lists.map(problems);
        yield* settled(() => served.events.length === 1);
        while (served.events.length === 0) yield* TestClock.withLive(Effect.sleep("5 millis"));
        yield* TestClock.adjust("499 millis");
        expect(said()).toStrictEqual([]);
        yield* TestClock.adjust("1 millis");
        const others = ["the ui module of acme/notes is still loading", "Loaded"];
        expect(said()).toStrictEqual([others]);
        yield* TestClock.adjust("9499 millis");
        expect(said()).toStrictEqual([others]);
        yield* TestClock.adjust("1 millis");
        const without = ["the ui module of acme/notes did not finish loading within 10s", "Loaded"];
        expect(said()).toStrictEqual([others, without]);
        const tab = { feature: "acme/todo/list", props: { list: "today" } };
        const [before, after] = yield* Effect.forEach(lists, (list) => planRoot(list, tab));
        expect(after?._tag).toBe("Show");
        expect(after?.key).toBe(before?.key);

        yield* server.stop;
        yield* writeFile(`${home}/notes.js`, fixed);
        yield* window.reconnect(startServer(home, serverDir, listed));
        const last = yield* window.until(loaded("acme/notes", sha256Of(fixed)));
        expect(problems(last)).toStrictEqual(["Loaded", "Loaded"]);
        expect(served.events).toStrictEqual(["build A"]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "shows the plugins that load late together, and imports a bundle still loading when pico/server comes back only once",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const lateText = "// acme/bad, loads late\n";
        yield* writeFile(`${home}/todo.js`, textA);
        yield* writeFile(`${home}/notes.js`, notesText);
        yield* writeFile(`${home}/bad.js`, lateText);
        const listed = [
          withUi,
          naming("todo", `${home}/todo.js`),
          naming("notes", `${home}/notes.js`),
          naming("bad", `${home}/bad.js`),
        ];
        const server = yield* startServer(home, serverDir, listed);
        const served = bundles([textA], { [lateText]: uiModule("acme/bad", Layer.empty) });
        const notes = yield* Deferred.make<void>();
        const late = yield* Deferred.make<void>();
        let answered = 0;
        const window = yield* pluginsWith(
          serverDir,
          yield* deviceStore,
          (text) =>
            Effect.tap(served.importBundle(text), () =>
              text === notesText
                ? Deferred.await(notes)
                : text === lateText
                  ? Deferred.await(late)
                  : Effect.void,
            ),
          (real) => ({
            ...real,
            call: (action, input) =>
              Effect.tap(real.call(action, input), () =>
                Effect.sync(() => {
                  if (action.name === UiApi.actions.list.name) answered += 1;
                }),
              ),
          }),
        );
        const lists: Array<ReadonlyArray<string>> = [];
        yield* window.plugins.pipe(
          Stream.runForEach((list) => Effect.sync(() => lists.push(problems(list).toSorted()))),
          Effect.forkScoped,
        );
        while (served.imported.length < 3) yield* TestClock.withLive(Effect.sleep("5 millis"));
        yield* TestClock.adjust("500 millis");
        yield* server.stop;
        yield* window.reconnect(startServer(home, serverDir, listed));
        while (answered < 2) yield* TestClock.withLive(Effect.sleep("5 millis"));
        while (lists.length < 2) {
          yield* TestClock.withLive(Effect.sleep("5 millis"));
          yield* TestClock.adjust("100 millis");
        }
        const waiting = [
          "Loaded",
          "the ui module of acme/bad is still loading",
          "the ui module of acme/notes is still loading",
        ];
        expect(lists).toStrictEqual([waiting, waiting]);
        yield* Deferred.succeed(notes, undefined);
        yield* settled(() => lists.length > 2);
        expect(lists).toHaveLength(2);
        yield* Deferred.succeed(late, undefined);
        yield* window.until((list) => list.every((plugin) => plugin._tag === "Loaded"));
        yield* settled(() => lists.length > 3);
        expect(lists.slice(2)).toStrictEqual([["Loaded", "Loaded", "Loaded"]]);
        expect(served.imported.toSorted()).toStrictEqual([lateText, notesText, textA].toSorted());
        expect(served.events).toStrictEqual(["build A"]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect("gives a bundle's text all the time that pico/server takes to send it", () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      yield* writeFile(`${home}/notes.js`, notesText);
      yield* startServer(home, serverDir, [withUi, naming("notes", `${home}/notes.js`)]);
      const asked = yield* Deferred.make<void>();
      const sent = yield* Deferred.make<void>();
      const { first } = yield* pluginsWith(
        serverDir,
        yield* deviceStore,
        bundles([]).importBundle,
        (real) => ({
          ...real,
          call: (action, input) =>
            action.name === UiApi.actions.source.name
              ? (Deferred.succeed(asked, undefined).pipe(
                  Effect.andThen(Deferred.await(sent)),
                  Effect.as(notesText),
                ) as never)
              : real.call(action, input),
        }),
      );
      yield* Deferred.await(asked);
      yield* TestClock.adjust("11 seconds");
      yield* Deferred.succeed(sent, undefined);
      expect(problems(yield* first)).toStrictEqual(["Loaded"]);
    }).pipe(Effect.scoped),
  );
});
