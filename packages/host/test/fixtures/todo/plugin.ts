import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { TodoApi } from "./api.ts";

// A marker beside the bundle shows whether the daemon imported it.
await Bun.write(new URL("./imported", import.meta.url), "");

export default Plugin.define(TodoApi, {
  settings: Schema.Struct({ limit: Schema.optionalKey(Schema.FiniteFromString) }),
  setup: ({ limit }) =>
    Effect.gen(function* () {
      const titles = yield* Ref.make<ReadonlyArray<string>>([]);
      return {
        add: {
          run: ({ title }) =>
            Effect.gen(function* () {
              const all = yield* Ref.updateAndGet(titles, (list) => [...list, title]);
              yield* Hooks.run(TodoApi.hooks.added, { title }, { plugins: "all" });
              return { count: all.length };
            }),
        },
        list: {
          run: () => Effect.map(Ref.get(titles), (all) => ({ titles: all, limit: limit ?? null })),
        },
        count: { run: ({ n }) => Effect.succeed(Stream.range(1, n)) },
      };
    }),
});
