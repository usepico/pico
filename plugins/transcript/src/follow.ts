import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { ActionFailed } from "@usepico/kernel-api";
import type { Entries } from "./entries.ts";
import { Seq, type SessionId } from "./ids.ts";
import type { Sessions } from "./sessions.ts";
import type { WakeUps } from "./wake-ups.ts";

export const follow = (
  entries: Entries,
  sessions: Sessions,
  wakeUps: WakeUps,
  { session, after = Seq.make(0) }: { readonly session: SessionId; readonly after?: Seq },
) =>
  Effect.gen(function* () {
    const replaced = yield* sessions.replaced(session);
    const wakeUp = yield* wakeUps.register;
    const exists = Effect.map(Effect.orDie(sessions.find(session)), (found) => found !== null);
    if (!(yield* exists)) return yield* ActionFailed.failed(`no session has the id ${session}`);
    return Stream.paginate(after, (last: Seq) =>
      Effect.gen(function* () {
        const page = (yield* Effect.orDie(entries.read({ session, after: last }))).entries;
        if (yield* replaced) return [[], Option.none()] as const;
        const newest = page.at(-1);
        if (newest !== undefined) return [page, Option.some(newest.seq)] as const;
        if (!(yield* exists)) return [page, Option.none()] as const;
        yield* Queue.take(wakeUp);
        return [page, Option.some(last)] as const;
      }),
    );
  });
