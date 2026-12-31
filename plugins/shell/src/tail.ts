import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import type { JobId } from "@usepico/jobs/api";
import type { Store } from "./commands.ts";
import { lastLines } from "./lines.ts";
import { livePoll } from "./limits.ts";

export const tailOf = (commands: Store, job: JobId) =>
  Effect.gen(function* () {
    const entry = (yield* commands.unsettled).find(({ id }) => id === job);
    const meta = entry === undefined ? undefined : yield* commands.meta(entry.session, job);
    if (entry === undefined || meta === undefined) return Stream.empty;
    const dir = commands.dir(entry.session, job);
    return Stream.paginate(
      { first: true, shown: undefined as ReadonlyArray<string> | undefined },
      (state) =>
        Effect.gen(function* () {
          if (!state.first) yield* Effect.sleep(livePoll);
          const over = !(yield* commands.isLive(job)) || (yield* commands.ended(dir));
          const { bytes, fromStart } = yield* commands.window(dir);
          const lines = lastLines(bytes, fromStart);
          const changed = state.first || lines.join("\n") !== state.shown?.join("\n");
          const items = !changed
            ? []
            : [state.first ? { command: meta.command, lines } : { lines }];
          return [
            items,
            over ? Option.none() : Option.some({ first: false, shown: lines }),
          ] as const;
        }).pipe(Effect.provide(BunFileSystem.layer)),
    );
  }).pipe(Effect.provide(BunFileSystem.layer));
