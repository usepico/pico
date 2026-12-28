import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Actions } from "@usepico/kernel-api";
import { Archive } from "@usepico/loop/api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";

const keptAfterArchive = Duration.toMillis(Duration.days(3));

const decodeArchive = Schema.decodeUnknownEffect(Archive);

export const isOver = (session: SessionId) =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    if ((yield* Actions.call(TranscriptApi.actions.session, { session })) === null) return true;
    const {
      entries: [newest],
    } = yield* Actions.call(TranscriptApi.actions.read, {
      session,
      where: { _tag: "In", field: "kind", values: ["archive"] },
      order: "desc",
      limit: 1,
    });
    if (newest === undefined) return false;
    const { archived } = yield* decodeArchive(newest.data);
    return archived && now - newest.at >= keptAfterArchive;
  });
