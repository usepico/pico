import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as Kernel from "@pico/kernel";
import { type HandlerOptions, Hooks, KernelApi } from "@pico/kernel-api";

export type Definition = Kernel.Enabled["definition"];
export type Lines = Array<string>;

export const entry = (
  definition: Definition,
  options: Partial<Omit<Kernel.Enabled, "definition">> = {},
): Kernel.Enabled => ({
  definition,
  settings: {},
  yields: false,
  dataDir: `/data/${definition.api.name}`,
  ...options,
});

export const requiring = (
  definition: Definition,
  ...required: ReadonlyArray<{ readonly api: Definition["api"] } | Definition["api"]>
): Definition => ({
  ...definition,
  requires: required.map((each) => ("api" in each ? each.api : each)),
});

export const traced =
  (
    lines: Lines,
    name: string,
    options: {
      readonly started?: HandlerOptions;
      readonly setup?: Effect.Effect<void, unknown, Scope.Scope>;
    } = {},
  ) =>
  () =>
    Effect.gen(function* () {
      lines.push(`setup ${name}`);
      yield* Effect.addFinalizer(() => Effect.sync(() => lines.push(`close ${name}`)));
      if (options.started !== undefined)
        yield* Hooks.on(
          KernelApi.hooks.started,
          () => Effect.sync(() => lines.push(`started ${name}`)),
          options.started,
        );
      yield* options.setup ?? Effect.void;
    });
