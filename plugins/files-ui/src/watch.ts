import { isDeepStrictEqual } from "node:util";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type { ActionFailed } from "@usepico/kernel-api";
import { describe, type Known } from "./disk.ts";
import { loop, pulse } from "./follow.ts";
import { relativePath, resolvePath } from "./paths.ts";
import type { FileState } from "./schemas.ts";
import { targetsFor, watches } from "./targets.ts";

export const watchPath = (home: string, given: string) =>
  Stream.callback<FileState, ActionFailed>((out) =>
    Effect.gen(function* () {
      const path = resolvePath(home, given);
      if (path === undefined) {
        Queue.offerUnsafe(out, { _tag: "Unreadable", reason: relativePath(given) });
        return yield* Effect.never;
      }
      const poked = yield* pulse;
      const folders = yield* watches(() => Queue.offerUnsafe(poked, undefined));
      let last: FileState | undefined;
      let known: Known | undefined;
      const evaluate = Effect.gen(function* () {
        folders.sync(yield* Effect.promise(() => targetsFor(path, false)));
        const next = yield* Effect.promise(() => describe(path, known));
        known = next.known;
        if (!isDeepStrictEqual(next.state, last)) {
          last = next.state;
          Queue.offerUnsafe(out, next.state);
        }
      });
      yield* evaluate;
      return yield* loop(poked, () => evaluate);
    }),
  );
