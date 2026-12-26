import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Hooks, KernelApi, Plugin, type StartProblem } from "@usepico/kernel-api";
import type { Started } from "@usepico/page-build/page";
import { DaemonApi, Restarting } from "./api.ts";

export class Restart extends Schema.TaggedError<Restart, { readonly brand: unique symbol }>()(
  "Restart",
  {},
) {}

export type RefuseStart = (problems: ReadonlyArray<StartProblem>) => Effect.Effect<void>;

export const daemonPlugin = (
  restart: Effect.Effect<void>,
  started: Effect.Effect<Started>,
  refuseStart: RefuseStart = () => Effect.void,
) =>
  Plugin.define(DaemonApi, {
    setup: () =>
      Effect.gen(function* () {
        yield* Hooks.on(
          KernelApi.hooks["start-check"],
          (value) =>
            Effect.as(value.problems.length > 0 ? refuseStart(value.problems) : Effect.void, value),
          { stage: "final" },
        );
        return {
          restart: { run: () => Effect.as(restart, Restarting.make({})) },
          plugins: { run: () => started },
        };
      }),
  });
