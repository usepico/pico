import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type { Entries } from "./entries.ts";
import type { Seq } from "./ids.ts";
import type { WakeUps } from "./wake-ups.ts";

export const tail = (entries: Entries, wakeUps: WakeUps) =>
  Effect.gen(function* () {
    const wakeUp = yield* wakeUps.register;
    const head = yield* Effect.orDie(entries.head);
    return Stream.paginate(head, (last: Seq) =>
      Effect.gen(function* () {
        const page = yield* Effect.orDie(entries.after(last));
        if (page.length === 0) yield* Queue.take(wakeUp);
        return [page, Option.some(page.at(-1)?.seq ?? last)] as const;
      }),
    );
  });
