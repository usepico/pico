import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import type { Plugin } from "@usepico/ui-page/front-end";
import { planRoot } from "@usepico/ui-page/roots";
import { picoHome, startServer } from "@usepico/ui-page/testing";
import {
  bundles,
  deviceStore,
  failureReader,
  failuresWhere,
  listing,
  loaded,
  notesText,
  pluginsWith,
  problems,
  settled,
  sha256Of,
  textA,
  uiModule,
} from "../../test/plugins.ts";

const todo = (text: string) => ({ plugin: "acme/todo", text });
const notes = { plugin: "acme/notes", text: notesText };

describe("the window while it loads its plugins", () => {
  it.effect("loads all listed plugins at once", () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      yield* startServer(home, serverDir, []);
      const served = bundles([textA]);
      const both = yield* Deferred.make<void>();
      const source = listing((text) =>
        Effect.gen(function* () {
          const exports = yield* served.importBundle(text);
          if (served.imported.length === 2) yield* Deferred.succeed(both, undefined);
          yield* Deferred.await(both);
          return exports;
        }),
      );
      source.set([todo(textA), notes]);
      const { first } = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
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
        const server = yield* startServer(home, serverDir, []);
        const { importBundle, module } = stuck[what];
        const fixed = "// acme/notes, fixed\n";
        const served = bundles([textA], {
          [fixed]: uiModule("acme/notes", Layer.empty),
          ...(module === undefined ? {} : { [notesText]: module }),
        });
        const source = listing((text) =>
          text === notesText && importBundle !== undefined
            ? importBundle()
            : served.importBundle(text),
        );
        source.set([notes, todo(textA)]);
        const window = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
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
        source.set([{ plugin: "acme/notes", text: fixed }, todo(textA)]);
        yield* window.reconnect(startServer(home, serverDir, []));
        const last = yield* window.until(loaded("acme/notes", sha256Of(fixed)));
        expect(problems(last)).toStrictEqual(["Loaded", "Loaded"]);
        expect(served.events).toStrictEqual(["build A"]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "tells through UiPlugin.LoadFailures that a plugin did not finish loading only after the 10 seconds, and tells of it no more once its next version loads",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const server = yield* startServer(home, serverDir, []);
        const fixed = "// acme/notes, fixed\n";
        const served = bundles([], {
          reader: failureReader,
          [fixed]: uiModule("acme/notes", Layer.empty),
        });
        const source = listing((text) =>
          text === notesText ? Effect.never : served.importBundle(text),
        );
        source.set([notes, { plugin: "acme/reader", text: "reader" }]);
        const window = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
        const lists: Array<ReadonlyArray<Plugin>> = [];
        yield* window.plugins.pipe(
          Stream.runForEach((list) => Effect.sync(() => lists.push(list))),
          Effect.forkScoped,
        );
        while (served.imported.length === 0) yield* TestClock.withLive(Effect.sleep("5 millis"));
        yield* TestClock.adjust("500 millis");
        const reader = () => lists.at(-1) ?? [];
        expect(yield* failuresWhere(reader(), () => true)).toStrictEqual([]);
        yield* TestClock.adjust("9500 millis");
        expect(yield* failuresWhere(reader(), (list) => list.length > 0)).toStrictEqual([
          { plugin: "acme/notes", reason: "it did not finish loading within 10s" },
        ]);

        yield* server.stop;
        source.set([
          { plugin: "acme/notes", text: fixed },
          { plugin: "acme/reader", text: "reader" },
        ]);
        yield* window.reconnect(startServer(home, serverDir, []));
        const last = yield* window.until(loaded("acme/notes", sha256Of(fixed)));
        expect(yield* failuresWhere(last, () => true)).toStrictEqual([]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "shows the plugins that load late together, and imports a module still loading when pico/server comes back only once",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const lateText = "// acme/bad, loads late\n";
        const server = yield* startServer(home, serverDir, []);
        const served = bundles([textA], { [lateText]: uiModule("acme/bad", Layer.empty) });
        const notesLoaded = yield* Deferred.make<void>();
        const late = yield* Deferred.make<void>();
        const source = listing((text) =>
          Effect.tap(served.importBundle(text), () =>
            text === notesText
              ? Deferred.await(notesLoaded)
              : text === lateText
                ? Deferred.await(late)
                : Effect.void,
          ),
        );
        source.set([todo(textA), notes, { plugin: "acme/bad", text: lateText }]);
        const window = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
        const lists: Array<ReadonlyArray<string>> = [];
        yield* window.plugins.pipe(
          Stream.runForEach((list) => Effect.sync(() => lists.push(problems(list).toSorted()))),
          Effect.forkScoped,
        );
        while (served.imported.length < 3) yield* TestClock.withLive(Effect.sleep("5 millis"));
        yield* TestClock.adjust("500 millis");
        yield* server.stop;
        yield* window.reconnect(startServer(home, serverDir, []));
        while (source.asked() < 2) yield* TestClock.withLive(Effect.sleep("5 millis"));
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
        yield* Deferred.succeed(notesLoaded, undefined);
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
});
