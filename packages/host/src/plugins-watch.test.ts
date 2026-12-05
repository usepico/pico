import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Scheduler from "effect/Scheduler";
import type * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Actions, PluginId } from "@pico/plugin-api";
import * as Host from "@pico/host";
import { homeWith } from "../test/boot.ts";
import { drainable } from "../test/drain.ts";
import { interloper, writeAt } from "../test/files.ts";
import { liveObjects } from "../test/heap.ts";
import { hosted, probe } from "../test/hosted.ts";

const quiet = PluginId.make("test/quiet");
const fine = PluginId.make("test/fine");

const toml = `[plugins."test/quiet"]
enabled = true

[plugins."test/fine"]
limit = 3
`;

describe("plugins_watch", () => {
  it.effect(
    "gives the plugins_list output first, then the new output after each config_* or plugins_* write that changes it",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({ toml, user: { probe } });
        const host = yield* hosted(home);
        const listed = Effect.map(host.client.call("plugins_list", {}), (outcome) =>
          outcome._tag === "Success" ? outcome.output : outcome,
        );
        const items = yield* Queue.unbounded<Schema.Json>();
        yield* Effect.forkChild(
          Stream.runForEach(host.client.subscribe("plugins_watch", {}), (item) =>
            Queue.offer(items, item),
          ),
        );
        const first = yield* Queue.take(items);
        expect(first).toStrictEqual(yield* listed);
        expect(first).toMatchObject({ restartPending: false });

        yield* writeAt(`${home}/user/pico.toml`, toml.replace("limit = 3", "limit = 4"));
        yield* host.call(Actions.call(Host.Plugins.actions.disable, { plugin: quiet }));
        const disabled = yield* Queue.take(items);
        expect(disabled).toStrictEqual(yield* listed);
        expect(disabled).toMatchObject({ restartPending: true });

        const { revision } = yield* host.call(
          Actions.call(Host.Config.actions.get, { plugin: fine }),
        );
        yield* host.call(
          Actions.call(Host.Config.actions.set, { plugin: fine, settings: { limit: 3 }, revision }),
        );
        yield* host.call(Actions.call(Host.Plugins.actions.enable, { plugin: quiet }));
        const restored = yield* Queue.take(items);
        expect(restored).toStrictEqual(yield* listed);
        expect(restored).toMatchObject({ restartPending: false });
        expect(yield* Queue.size(items)).toBe(0);
      }),
  );

  it.effect(
    "gives the new output after a plugins_disable write whose caller is interrupted while pico.toml is being replaced",
    () => {
      const { scheduler, drained } = drainable();
      return Effect.gen(function* () {
        const other = interloper();
        const home = yield* homeWith({ toml, user: { probe } });
        const host = yield* hosted(home, { fileSystem: other.layer });
        const items = yield* Queue.unbounded<Schema.Json>();
        yield* Effect.forkChild(
          Stream.runForEach(host.client.subscribe("plugins_watch", {}), (item) =>
            Queue.offer(items, item),
          ),
        );
        expect(yield* Queue.take(items)).toMatchObject({ restartPending: false });

        const renaming = yield* Deferred.make<void>();
        const land = yield* Deferred.make<void>();
        yield* other.landNextRenameAfter(
          Effect.andThen(Deferred.succeed(renaming, undefined), Deferred.await(land)),
        );
        const disabling = yield* Effect.forkChild(
          host.client.call("plugins_disable", { plugin: quiet }),
        );
        yield* Deferred.await(renaming);
        yield* Effect.sync(() => disabling.interruptUnsafe());
        yield* drained;
        yield* Deferred.succeed(land, undefined);
        const disabled = yield* Queue.take(items);
        expect(disabled).toMatchObject({ restartPending: true });
        expect(disabled).toStrictEqual(
          yield* Effect.map(host.client.call("plugins_list", {}), (outcome) =>
            outcome._tag === "Success" ? outcome.output : outcome,
          ),
        );
        expect(Exit.hasInterrupts(yield* Fiber.await(disabling))).toBe(true);
      }).pipe(Effect.provideService(Scheduler.Scheduler, scheduler));
    },
  );

  it.effect("keeps pushing to a subscriber while another subscriber stops pulling", () =>
    Effect.gen(function* () {
      const home = yield* homeWith({ toml, user: { probe } });
      const host = yield* hosted(home);
      const paused = yield* Stream.toPull(host.client.subscribe("plugins_watch", {}));
      expect(yield* paused).toMatchObject([{ restartPending: false }]);
      const items = yield* Queue.unbounded<Schema.Json>();
      yield* Effect.forkChild(
        Stream.runForEach(host.client.subscribe("plugins_watch", {}), (item) =>
          Queue.offer(items, item),
        ),
      );
      expect(yield* Queue.take(items)).toMatchObject({ restartPending: false });

      yield* host.client.call("plugins_disable", { plugin: quiet });
      expect(yield* Queue.take(items)).toMatchObject({ restartPending: true });
      yield* host.client.call("plugins_enable", { plugin: quiet });
      expect(yield* Queue.take(items)).toMatchObject({ restartPending: false });
    }),
  );

  it.effect(
    "holds at most one write for a subscriber that stops pulling: 1000 more plugins_* writes leave the live heap as it was, and its next pull gives the current output",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({ toml, user: { probe } });
        const host = yield* hosted(home);
        const pull = yield* Stream.toPull(host.client.subscribe("plugins_watch", {}));
        expect(yield* pull).toMatchObject([{ restartPending: false }]);
        const round = Effect.forEach(
          Array.from({ length: 1000 }, (_, index) =>
            index % 2 === 0 ? "plugins_disable" : "plugins_enable",
          ),
          (action) => host.client.call(action, { plugin: quiet }),
          { discard: true },
        );
        yield* round;
        const before = liveObjects();
        yield* round;
        expect(liveObjects() - before).toBeLessThan(500);

        yield* host.client.call("plugins_disable", { plugin: quiet });
        expect(yield* pull).toStrictEqual([
          yield* Effect.map(host.client.call("plugins_list", {}), (outcome) =>
            outcome._tag === "Success" ? outcome.output : outcome,
          ),
        ]);
      }),
    // 2000 pico.toml writes and four full collections take about 2 s alone and more under a loaded test:all.
    30_000,
  );
});
