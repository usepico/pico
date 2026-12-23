import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Actions } from "@usepico/kernel-api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { SessionModel } from "./entry.ts";

const decodeModel = Schema.decodeUnknownEffect(SessionModel);

export const sessionModel = (session: SessionId) =>
  Effect.gen(function* () {
    const {
      entries: [entry],
    } = yield* Actions.call(TranscriptApi.actions.read, {
      session,
      where: { _tag: "In", field: "kind", values: ["model"] },
      order: "desc",
      limit: 1,
    });
    return entry === undefined ? undefined : yield* Effect.orDie(decodeModel(entry.data));
  });

export const answerModel = ({ session }: { readonly session: SessionId }) =>
  Effect.map(sessionModel(session), (found) => found ?? ({ _tag: "NoSession" } as const));
