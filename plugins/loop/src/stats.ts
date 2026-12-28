import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Actions } from "@usepico/kernel-api";
import type { InputRecord, RequestRecord, RunRecord, ToolRecord } from "@usepico/stats/api";
import { recordsFromEntries } from "@usepico/stats/api";
import { type Seq, TranscriptApi } from "@usepico/transcript/api";
import { Input, ModelResult, RunEnd, ToolResult } from "./entry.ts";

const decodeInput = Schema.decodeUnknownOption(Input);
const decodeRunEnd = Schema.decodeUnknownOption(RunEnd);
const decodeModelResult = Schema.decodeUnknownOption(ModelResult);
const decodeToolResult = Schema.decodeUnknownOption(ToolResult);

type Draft<A extends { readonly id: string }> = Omit<A, "id">;

export const inputsOf = (after: string | null) =>
  recordsFromEntries<InputRecord>("input", after, ({ session, at, data }) =>
    Effect.succeed(
      Option.match(decodeInput(data), {
        onNone: () => undefined,
        onSome: ({ from, notice }): Draft<InputRecord> => ({
          session,
          at,
          from,
          notice: notice === true,
        }),
      }),
    ),
  );

const startOf = (session: RunRecord["session"], end: Seq) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, {
      session,
      before: end,
      where: { _tag: "In", field: "kind", values: ["run-start"] },
      order: "desc",
      limit: 1,
    }),
    ({ entries }) => entries[0]?.at ?? null,
  );

export const runsOf = (after: string | null) =>
  recordsFromEntries<RunRecord>("run-end", after, ({ seq, session, at, data }) =>
    Option.match(decodeRunEnd(data), {
      onNone: () => Effect.succeed(undefined),
      onSome: ({ _tag }) =>
        Effect.map(startOf(session, seq), (startedAt): Draft<RunRecord> => ({
          session,
          startedAt,
          endedAt: at,
          end: _tag,
        })),
    }),
  );

export const requestsOf = (after: string | null) =>
  recordsFromEntries<RequestRecord>("model-result", after, ({ session, at, data }) =>
    Effect.succeed(
      Option.match(decodeModelResult(data), {
        onNone: () => undefined,
        onSome: (result): Draft<RequestRecord> => ({
          session,
          startedAt: result.startedAt ?? null,
          at,
          purpose: "chat",
          model: result.model,
          usage: result._tag === "Reply" ? result.usage : null,
          error: result._tag === "Reply" ? null : result.error._tag,
        }),
      }),
    ),
  );

export const toolsOf = (after: string | null) =>
  recordsFromEntries<ToolRecord>("tool-result", after, ({ session, at, data }) =>
    Effect.succeed(
      Option.match(decodeToolResult(data), {
        onNone: () => undefined,
        onSome: (result): Draft<ToolRecord> => ({
          session,
          startedAt: result.startedAt ?? null,
          at,
          action: result.action ?? null,
          failed: result.failed,
        }),
      }),
    ),
  );
