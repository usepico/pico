import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Actions } from "@usepico/kernel-api";
import { type Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { type Asked, AsideEntry, asideKind } from "./entry.ts";
import type { ThreadId } from "./thread-id.ts";

const decode = Schema.decodeUnknownEffect(AsideEntry);

export const exchangeCap = 20;

export const exchangesOf = (session: SessionId, thread: ThreadId) =>
  Effect.gen(function* () {
    const newestFirst: Array<Asked> = [];
    let before: Seq | undefined;
    while (newestFirst.length < exchangeCap) {
      const { entries } = yield* Actions.call(TranscriptApi.actions.read, {
        session,
        where: { _tag: "In", field: "kind", values: [asideKind] },
        order: "desc",
        ...(before === undefined ? {} : { before }),
      });
      if (entries.length === 0) break;
      for (const { data } of entries) {
        const aside = yield* Effect.orDie(decode(data));
        if (aside._tag === "Asked" && aside.thread === thread) newestFirst.push(aside);
      }
      before = entries.at(-1)?.seq;
    }
    return newestFirst.slice(0, exchangeCap).toReversed();
  });
