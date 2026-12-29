import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Tabs, UiPlugin } from "@usepico/ui/client";
import { baseBindings, KeysUi } from "../api.ts";
import type { Known } from "../view.ts";

// The bindings, the commands and the chosen sidebar as they are now, and after each change.
export const knownKeys = Effect.gen(function* () {
  const loaded = yield* UiPlugin.Loaded;
  const { all } = yield* Tabs;
  const resolve = yield* KeysUi.hooks.bindings.runner;
  return Stream.zipLatestAll(resolve(Stream.succeed(baseBindings)), loaded.changes, all).pipe(
    Stream.map(([bindings, { commands, sidebars }, tabs]) => ({
      known: {
        bindings,
        labels: new Map(commands.map(({ id, label }) => [id, label] as const)),
        sidebars,
      } satisfies Known,
      chosen: tabs.sidebar?.feature ?? null,
    })),
  );
});
