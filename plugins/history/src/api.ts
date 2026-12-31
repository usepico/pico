import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { time } from "./time.ts";

export const searchLimit = { default: 8, max: 50 } as const;
export const readLimit = { default: 20, max: 100 } as const;
export const window = { default: 3, max: 20 } as const;
export const shownLength = 2000;

const Role = Schema.Literals(["user", "assistant"]);

const between = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

const Filter = {
  role: Schema.optionalKey(Role),
  from: Schema.optionalKey(
    Schema.NonEmptyArray(Schema.String).annotate({
      description:
        "Only user messages sent by one of these, as the sender each user message shows; assistant messages have no sender and never match",
    }),
  ),
  since: Schema.optionalKey(
    time(
      "Only messages from this time on: an ISO 8601 date or date-time, in the daemon's local time zone unless it has an offset",
    ),
  ),
  until: Schema.optionalKey(time("Only messages from before this time, written as since is")),
};

const Shown = {
  seq: Seq,
  at: Schema.String,
  role: Role,
  from: Schema.optionalKey(Schema.String),
};

export const Hit = Schema.Struct({
  session: SessionId,
  ...Shown,
  snippet: Schema.String,
  matches: Schema.Array(Schema.Tuple([Schema.Int, Schema.Int])),
});
export type Hit = typeof Hit.Type;

export const ReadMessage = Schema.Struct({ ...Shown, text: Schema.String });
export type ReadMessage = typeof ReadMessage.Type;

export const HistoryApi = Plugin.api("pico/history", {
  actions: {
    search: Action.define({
      description: [
        "Search what was said in every session: the messages users sent and the text the assistant wrote, without tool calls, tool results or thinking.",
        "A message matches when it holds every word of query. A word also matches longer words it starts, so compaction finds compactions; Chinese, Japanese and Korean match exactly as written, from one character up. Nothing in query is an operator: AND, OR and NEAR are words like any other, and symbols such as quotes, * and - are not searched for. Words that a symbol joins, as in tool-call, must stand next to each other in a message.",
        "Answers total, the number of messages that match, and the best matches first, or the newest first with order newest, each with its session, seq, time, role, the sender of a user message, and a snippet around the words found. history_read shows a match's whole message and the messages around it.",
        "With onePerSession, each session that has a match answers one hit, its best match or, with order newest, its newest, and total, more, offset and limit count sessions, which come in the order of those hits.",
      ].join(" "),
      input: Schema.Struct({
        query: Schema.String,
        sessions: Schema.optionalKey(Schema.NonEmptyArray(Schema.String)),
        exceptSessions: Schema.optionalKey(Schema.Array(Schema.String)),
        ...Filter,
        order: Schema.optionalKey(Schema.Literals(["relevance", "newest"])),
        onePerSession: Schema.optionalKey(Schema.Boolean),
        limit: Schema.optionalKey(
          between(1, searchLimit.max).annotate({
            description: `Defaults to ${searchLimit.default}`,
          }),
        ),
        offset: Schema.optionalKey(between(0, Number.MAX_SAFE_INTEGER)),
        session: Schema.optionalKey(
          SessionId.annotate({
            description: "The session that asks; its matches are marked (this session)",
          }),
        ),
      }),
      output: Schema.Struct({
        hits: Schema.Array(Hit),
        more: Schema.Boolean,
        total: between(0, Number.MAX_SAFE_INTEGER),
        text: Schema.String,
      }),
    }),
    read: Action.define({
      description: [
        "Read one session's messages in seq order: what users sent and the text the assistant wrote, whole, without tool calls, tool results or thinking.",
        "around shows window messages on each side of a seq, such as a match history_search found, and the message at that seq whether or not it passes role, from, since and until; it takes no after, before, order or limit.",
        "after and before read the messages between two seqs, oldest first unless order is desc. With none of around, after and before, the newest messages come first.",
        `The text shows the first ${shownLength} characters of a message.`,
      ].join(" "),
      input: Schema.Struct({
        session: Schema.String,
        ...Filter,
        around: Schema.optionalKey(Seq),
        window: Schema.optionalKey(
          between(0, window.max).annotate({
            description: `Counts only the messages that pass the filters; defaults to ${window.default}`,
          }),
        ),
        after: Schema.optionalKey(Seq),
        before: Schema.optionalKey(Seq),
        order: Schema.optionalKey(Schema.Literals(["asc", "desc"])),
        limit: Schema.optionalKey(
          between(1, readLimit.max).annotate({
            description: `Defaults to ${readLimit.default}`,
          }),
        ),
      }),
      output: Schema.Struct({
        messages: Schema.Array(ReadMessage),
        more: Schema.Boolean,
        text: Schema.String,
      }),
    }),
  },
});
