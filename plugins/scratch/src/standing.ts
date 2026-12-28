import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Actions } from "@usepico/kernel-api";
import { Archive } from "@usepico/loop/api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";

const decodeArchive = Schema.decodeUnknownEffect(Archive);

export type Standing =
  | { readonly _tag: "Gone" }
  | { readonly _tag: "Active" }
  | { readonly _tag: "Archived"; readonly since: number };

const gone: Standing = { _tag: "Gone" };
const active: Standing = { _tag: "Active" };

export const standingOf = (session: SessionId) =>
  Effect.gen(function* () {
    if ((yield* Actions.call(TranscriptApi.actions.session, { session })) === null) return gone;
    const {
      entries: [newest],
    } = yield* Actions.call(TranscriptApi.actions.read, {
      session,
      where: { _tag: "In", field: "kind", values: ["archive"] },
      order: "desc",
      limit: 1,
    });
    if (newest === undefined) return active;
    const { archived } = yield* decodeArchive(newest.data);
    return archived ? ({ _tag: "Archived", since: newest.at } satisfies Standing) : active;
  });
