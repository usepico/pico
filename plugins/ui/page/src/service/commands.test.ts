import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { UiPlugin } from "@usepico/ui/client";
import { picoHome, startServer } from "@usepico/ui-page/testing";
import {
  bundles,
  deviceStore,
  listing,
  loaded,
  pluginsWith,
  settled,
  sha256Of,
  textA,
  uiModule,
} from "../../test/plugins.ts";

const todoList = { feature: "acme/todo/list", props: {} };

it.effect(
  "a command of a loaded plugin runs with the window's services, opens the tab it returns for no tab of its own with the tab it started from, and opens nothing when it returns null",
  () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      yield* startServer(home, serverDir, []);
      const from = { feature: "acme/todo/item", props: { id: "7" } };
      const seen: Array<UiPlugin.Contributions> = [];
      const reading = Layer.effectDiscard(
        Effect.flatMap(UiPlugin.Loaded, (given) =>
          Effect.forkScoped(
            Stream.runForEach(given.changes, (each) => Effect.sync(() => void seen.push(each))),
          ),
        ),
      );
      const { importBundle } = bundles([], {
        [textA]: uiModule("acme/todo", reading, [], Stream.empty, [
          {
            id: "acme/todo/open",
            label: "Open the list",
            run: Effect.succeed({ ...todoList, where: "beside", from }),
          },
          { id: "acme/todo/nothing", label: "Nothing", run: Effect.succeed(null) },
          {
            id: "acme/todo/fail",
            label: "Fail",
            run: Effect.fail(new UiPlugin.CommandFailed({ message: "No list is open." })),
          },
        ]),
      });
      const source = listing(importBundle);
      source.set([{ plugin: "acme/todo", text: textA }]);
      const { until, requests, shell } = yield* pluginsWith(
        serverDir,
        yield* deviceStore,
        source.layer,
      );
      const list = yield* until(loaded("acme/todo", sha256Of(textA)));
      const commands = list.flatMap((plugin) => (plugin._tag === "Loaded" ? plugin.commands : []));
      expect(commands.map(({ id, label, plugin }) => [plugin, id, label])).toStrictEqual([
        ["acme/todo", "acme/todo/open", "Open the list"],
        ["acme/todo", "acme/todo/nothing", "Nothing"],
        ["acme/todo", "acme/todo/fail", "Fail"],
      ]);
      yield* settled(() => seen.length > 0);
      expect(seen.at(-1)?.commands.map(({ id }) => id)).toStrictEqual([
        "acme/todo/open",
        "acme/todo/nothing",
        "acme/todo/fail",
      ]);
      yield* SubscriptionRef.set(shell, [
        { plugin: "pico/ui", id: "pico/ui/toggle", label: "Toggle", run: Effect.void },
      ]);
      yield* settled(() => seen.at(-1)?.commands.length === 4);
      expect(seen.at(-1)?.commands.map(({ id }) => id)).toStrictEqual([
        "pico/ui/toggle",
        "acme/todo/open",
        "acme/todo/nothing",
        "acme/todo/fail",
      ]);
      const [open, nothing, fail] = commands;
      yield* open?.run ?? Effect.die("no command");
      yield* nothing?.run ?? Effect.die("no command");
      const failed = yield* Effect.flip(fail?.run ?? Effect.die("no command"));
      expect(failed.message).toBe("No list is open.");
      expect(yield* Queue.takeAll(requests)).toStrictEqual([
        { ...todoList, where: "beside", from, caller: null, asked: expect.any(Number) },
      ]);
    }).pipe(Effect.scoped),
  30_000,
);

it.effect(
  "a command under way keeps the layer of its plugin open after that left the list, and opens its tab, while one pressed later does nothing",
  () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      const server = yield* startServer(home, serverDir, []);
      const answer = yield* Deferred.make<UiPlugin.Opened>();
      const events: Array<string> = [];
      const note = (event: string) => Effect.sync(() => events.push(event));
      const { importBundle } = bundles([], {
        [textA]: uiModule(
          "acme/todo",
          Layer.effectDiscard(Effect.addFinalizer(() => note("closed"))),
          [],
          Stream.empty,
          [
            {
              id: "acme/todo/slow",
              label: "Slow",
              run: Effect.andThen(note("pressed"), Deferred.await(answer)),
            },
          ],
        ),
      });
      const source = listing(importBundle);
      source.set([{ plugin: "acme/todo", text: textA }]);
      const { until, reconnect, requests } = yield* pluginsWith(
        serverDir,
        yield* deviceStore,
        source.layer,
      );
      const list = yield* until(loaded("acme/todo", sha256Of(textA)));
      const [slow] = list.flatMap((plugin) => (plugin._tag === "Loaded" ? plugin.commands : []));
      const press = Effect.forkScoped(slow?.run ?? Effect.die("no command"));
      const first = yield* press;
      yield* settled(() => events.length === 1);
      yield* server.stop;
      source.set([]);
      yield* reconnect(startServer(home, serverDir, []));
      yield* until((plugins) => plugins.length === 0);
      const late = yield* press;
      yield* settled(() => false);
      expect(events).toStrictEqual(["pressed"]);
      expect(Exit.isSuccess(yield* Fiber.await(late))).toBe(true);
      yield* Deferred.succeed(answer, { ...todoList, where: "tab" });
      yield* Fiber.join(first);
      yield* settled(() => events.length === 2);
      expect(events).toStrictEqual(["pressed", "closed"]);
      expect(yield* Queue.takeAll(requests)).toStrictEqual([
        { ...todoList, where: "tab", caller: null, asked: expect.any(Number) },
      ]);
    }).pipe(Effect.scoped),
  30_000,
);

class Board extends Feature.Service<Board>()("acme/todo/board", { props: Schema.Struct({}) }) {}

it.effect(
  "gives every plugin the Features of the tabs that plugins list, each with the props it opens with and its name for a title",
  () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      yield* startServer(home, serverDir, []);
      const seen: Array<UiPlugin.Contributions> = [];
      const reading = Layer.effectDiscard(
        Effect.flatMap(UiPlugin.Loaded, (given) =>
          Effect.forkScoped(
            Stream.runForEach(given.changes, (each) => Effect.sync(() => void seen.push(each))),
          ),
        ),
      );
      const { importBundle } = bundles([], {
        [textA]: uiModule("acme/todo", reading, [Board]),
      });
      const source = listing(importBundle);
      source.set([{ plugin: "acme/todo", text: textA }]);
      const { until } = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
      yield* until(loaded("acme/todo", sha256Of(textA)));
      yield* settled(() => seen.length > 0);
      expect(seen.at(-1)?.tabs).toStrictEqual([
        { feature: "acme/todo/board", props: {}, title: "acme/todo/board" },
      ]);
    }).pipe(Effect.scoped),
  30_000,
);
