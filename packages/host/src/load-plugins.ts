import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import type { HostPlugin } from "./host-plugin.ts";
import type { Off, Unloaded } from "./plan.ts";

export interface LoadedPlugins {
  readonly loaded: ReadonlyArray<HostPlugin>;
  readonly unloaded: ReadonlyArray<Unloaded>;
}

export interface Loading<R = never> {
  readonly package: string;
  readonly definition: Effect.Effect<HostPlugin["definition"], Off, R>;
}

// Loads the plugins all at once, so plugins that hang cost one import timeout together. A plugin that
// cannot load is off with the reason, and the others load as usual.
export const loadPlugins = <R>(
  plugins: ReadonlyArray<Loading<R>>,
): Effect.Effect<LoadedPlugins, never, R> =>
  Effect.forEach(
    plugins,
    ({ package: pkg, definition }) =>
      Effect.map(Effect.result(definition), (result) => ({ package: pkg, result })),
    { concurrency: "unbounded" },
  ).pipe(
    Effect.map((results) => ({
      loaded: results.flatMap(({ package: pkg, result }) =>
        Result.isSuccess(result) ? [{ package: pkg, definition: result.success }] : [],
      ),
      unloaded: results.flatMap(({ package: pkg, result }) =>
        Result.isFailure(result) ? [{ package: pkg, ...result.failure }] : [],
      ),
    })),
  );
