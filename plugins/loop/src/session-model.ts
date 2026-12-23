import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { type Entry, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { SessionModel } from "./entry.ts";

interface Input {
  readonly session: SessionId;
}

const decodeModel = Schema.decodeUnknownEffect(SessionModel);

const modelOf = (entry: Entry) => Effect.orDie(decodeModel(entry.data));

const newestModel = (session: SessionId) =>
  Effect.gen(function* () {
    const {
      entries: [entry],
      last,
    } = yield* Actions.call(TranscriptApi.actions.read, {
      session,
      where: { _tag: "In", field: "kind", values: ["model"] },
      order: "desc",
      limit: 1,
    });
    return { current: entry === undefined ? undefined : yield* modelOf(entry), last };
  });

export const sessionModel = (session: SessionId) =>
  Effect.map(newestModel(session), ({ current }) => current);

export const answerModel = ({ session }: Input) =>
  Effect.map(sessionModel(session), (found) => found ?? ({ _tag: "NoSession" } as const));

export const watchModel = ({ session }: Input) =>
  Effect.gen(function* () {
    const { current, last } = yield* newestModel(session);
    if (current === undefined || last === null)
      return yield* ActionFailed.failed(`no session with a model has the id ${session}`);
    const later = yield* Actions.subscribe(TranscriptApi.actions.follow, { session, after: last });
    return Stream.concat(
      Stream.succeed(current),
      later.pipe(
        Stream.filter(({ kind }) => kind === "model"),
        Stream.mapEffect(modelOf),
      ),
    );
  });
