import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type { ActionFailed } from "@usepico/kernel-api";
import { describe, type Known, sameState } from "./disk.ts";
import { loop, pulse } from "./following/follow.ts";
import { relativeReason, resolvePath } from "./paths.ts";
import type { FileState } from "./schemas.ts";
import { targetsFor, watches } from "./following/targets.ts";

export const watchPath = (home: string, given: string) =>
  Stream.callback<FileState, ActionFailed>((out) =>
    Effect.gen(function* () {
      const path = resolvePath(home, given);
      if (path === undefined) {
        Queue.offerUnsafe(out, { _tag: "Unreadable", reason: relativeReason });
        return yield* Effect.never;
      }
      const poked = yield* pulse;
      const folders = yield* watches(() => Queue.offerUnsafe(poked, undefined));
      let last: FileState | undefined;
      let known: Known | undefined;
      const evaluate = Effect.gen(function* () {
        const watched = yield* Effect.promise(async () =>
          folders.sync(await targetsFor(path, false)),
        );
        const next = yield* Effect.promise(() => describe(path, known));
        known = next.known;
        if (!sameState(last, next.state)) {
          last = next.state;
          Queue.offerUnsafe(out, next.state);
        }
        return watched;
      });
      return yield* loop(poked, () => evaluate, yield* evaluate);
    }),
  );
