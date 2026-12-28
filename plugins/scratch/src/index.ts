import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import { Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { TranscriptApi } from "@usepico/transcript/api";
import { ScratchApi } from "./api.ts";
import { scratchDirectories } from "./directories.ts";
import { scratchPart } from "./scratch-part.ts";

export const scratch = Plugin.define(ScratchApi, {
  requires: [TranscriptApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const directories = yield* scratchDirectories(yield* Paths.data);
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.map(directories.make(request.session), (directory) => ({
            ...request,
            system: [...request.system, { priority: 700, text: scratchPart(directory) }],
          })),
        { stage: "extend" },
      );
      yield* Hooks.on(
        LoopApi.hooks.deleted,
        (deleted) => Effect.as(directories.remove(deleted.session), deleted),
        { stage: "extend", timeout: Duration.minutes(2) },
      );
      yield* Hooks.on(
        KernelApi.hooks.started,
        () =>
          Effect.asVoid(
            Effect.forkIn(
              Effect.repeat(directories.sweep, Schedule.spaced(Duration.hours(1))),
              scope,
            ),
          ),
        { stage: "extend" },
      );
      return {
        prune: { run: ({ archivedForDays }) => Effect.orDie(directories.prune(archivedForDays)) },
      };
    }),
});

export default scratch;
