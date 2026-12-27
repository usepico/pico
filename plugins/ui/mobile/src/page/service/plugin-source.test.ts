import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { PluginSource } from "@usepico/ui-page/front-end";
import { Daemon } from "@usepico/ui/client";
import { pagePlugins } from "@usepico/ui-mobile/plugin-source";

const content = {
  id: "aaaaaaaaaaaa",
  plugins: [{ package: "@acme/todo", entry: "plugin.@acme+todo.js", id: "t1" }],
};

const started = {
  page: "aaaaaaaaaaaa",
  plugins: [{ package: "@acme/todo", name: "acme/todo", status: { _tag: "On" } }],
};

const daemon = Layer.succeed(Daemon, {
  call: () => Effect.succeed(started),
  subscribe: () => {
    throw new Error("not used");
  },
} as never);

it.effect(
  "keeps each pico's last plugins apart in one device store: a start with no pico runs those kept under its own key prefix and none of another's",
  () =>
    Effect.gen(function* () {
      const kv = yield* KeyValueStore.KeyValueStore;
      const env = Layer.merge(daemon, Layer.succeed(KeyValueStore.KeyValueStore, kv));
      const sourceIn = (keyPrefix: string) =>
        Effect.service(PluginSource).pipe(
          Effect.provide(
            Layer.provide(
              pagePlugins({ content, importEntry: () => Effect.succeed({}), keyPrefix }),
              env,
            ),
          ),
        );
      const first = yield* sourceIn("pico-a/");
      expect(yield* first.last).toStrictEqual([]);
      yield* first.now;
      expect((yield* first.last).map(({ plugin }) => plugin)).toStrictEqual(["acme/todo"]);
      expect((yield* (yield* sourceIn("pico-a/")).last).map(({ plugin }) => plugin)).toStrictEqual([
        "acme/todo",
      ]);
      expect(yield* (yield* sourceIn("pico-b/")).last).toStrictEqual([]);
    }).pipe(Effect.provide(KeyValueStore.layerMemory)),
);
