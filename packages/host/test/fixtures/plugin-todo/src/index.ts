import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { Setting, SettingsApi } from "@usepico/settings/api";
import { TodoApi } from "./api.ts";

const limit = {
  key: "acme/todo/limit",
  title: "Limit",
  description: "How many todos to keep.",
  schema: Schema.NullOr(Schema.Int),
  default: null,
} as const;

// A marker beside the bundle shows whether the daemon imported it.
await Bun.write(new URL("./imported", import.meta.url), "");

export default Plugin.define(TodoApi, {
  requires: [SettingsApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Setting.define(limit);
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
          run: () =>
            Effect.zipWith(Ref.get(titles), Setting.get(limit), (all, current) => ({
              titles: all,
              limit: current,
            })),
        },
        count: { run: ({ n }) => Effect.succeed(Stream.range(1, n)) },
      };
    }),
});
