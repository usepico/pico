import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import type * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Actions, PluginId } from "@pico/plugin-api";
import * as Host from "@pico/host";
import { homeWith } from "../test/boot.ts";
import { interloper, writeAt } from "../test/files.ts";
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
    "gives the new output after a plugins_disable write whose caller is interrupted once pico.toml is replaced",
    () =>
      Effect.gen(function* () {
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

        const replaced = yield* Deferred.make<void>();
        yield* other.afterNextRename(() =>
          Effect.andThen(Deferred.succeed(replaced, undefined), Effect.never),
        );
        const disabling = yield* Effect.forkChild(
          host.client.call("plugins_disable", { plugin: quiet }),
        );
        yield* Deferred.await(replaced);
        yield* Fiber.interrupt(disabling);
        const disabled = yield* Queue.take(items);
        expect(disabled).toMatchObject({ restartPending: true });
        expect(disabled).toStrictEqual(
          yield* Effect.map(host.client.call("plugins_list", {}), (outcome) =>
            outcome._tag === "Success" ? outcome.output : outcome,
          ),
        );
      }),
  );
});
