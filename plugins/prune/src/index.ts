import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { pruned } from "./pruned.ts";
import { rule } from "./rule.ts";

const PruneApi = Plugin.api("pico/prune", {});

export const prune = Plugin.define(PruneApi, {
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.succeed({
            ...request,
            system: [...request.system, { priority: 500, text: rule }],
          }),
        { stage: "extend" },
      );
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.succeed(
            request.system.some(({ text }) => text === rule)
              ? { ...request, entries: pruned(request.entries) }
              : request,
          ),
        { stage: "filter" },
      );
    }),
});

export default prune;
