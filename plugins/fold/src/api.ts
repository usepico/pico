import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";
import { utf8Length } from "./utf8.ts";

const keyCap = 256;
const summaryCap = 1024;
const bodyCap = 8192;

export const Version = Schema.Int.check(Schema.isGreaterThan(0)).pipe(
  Schema.brand("LedgerVersion"),
);
export type Version = typeof Version.Type;

const oneLine = Schema.isPattern(/^[^\n\v\f\r\u0085\u2028\u2029]+$/u, {
  expected: "one line of text, without line breaks",
});

const atMost = (cap: number) =>
  Schema.makeFilter((text: string) => utf8Length(text) <= cap, {
    expected: `a string of at most ${cap} bytes in UTF-8`,
  });

// The description goes on the string, as JSON Schema keeps no annotation of a check it cannot write.
const Key = Schema.String.annotate({
  description: `Names the entry, such as status/daemon; one line of at most ${keyCap} bytes in UTF-8`,
}).check(oneLine, atMost(keyCap));

const Summary = Schema.String.annotate({
  description: `The notice line's text; one line of at most ${summaryCap} bytes in UTF-8`,
}).check(oneLine, atMost(summaryCap));

const Body = Schema.String.annotate({
  description: `Detail that ledger_read shows, up to ${bodyCap} bytes in UTF-8`,
}).check(atMost(bodyCap));

const Written = Schema.Struct({ version: Version });

export const searchLimit = { default: 8, max: 50 } as const;

const between = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

export const Hit = Schema.Struct({
  key: Schema.String,
  version: Version,
  session: SessionId,
  at: Schema.String.annotate({
    description: "When the version was written, in ISO 8601 in UTC",
  }),
  summary: Schema.String,
  body: Schema.Boolean,
});
export type Hit = typeof Hit.Type;

export const FoldApi = Plugin.api("pico/fold", {
  actions: {
    write: Action.command({
      description:
        "Write a ledger entry of the session under key, replacing the entry the key holds. From the next request on, the ledger notice shows summary under key with the new version. Answers the version.",
      input: Schema.Struct({
        session: SessionId,
        key: Key,
        summary: Summary,
        body: Schema.optionalKey(Body),
      }),
      output: Written,
    }),
    invalidate: Action.command({
      description:
        "Drop the session's ledger entry under key from the ledger notice of the next requests by writing an invalidating version, and answer that version, also when the key holds no entry.",
      input: Schema.Struct({ session: SessionId, key: Key }),
      output: Written,
    }),
    read: Action.query({
      description:
        "Read one ledger version of any session, by the number the ledger notice or ledger_search shows after #: its key, summary and body, when it has one, and session, the session it belongs to, when that is not the caller's. Fails when no session has such a version, and for a version ledger_invalidate wrote, which holds no text.",
      input: Schema.Struct({ session: SessionId, version: Version }),
      output: Schema.Struct({
        key: Schema.String,
        summary: Schema.String,
        body: Schema.optionalKey(Schema.String),
        session: Schema.optionalKey(SessionId),
      }),
    }),
    search: Action.query({
      description: [
        "Search the ledger entries that each session's latest model request showed in its ledger notice, by their keys, summaries and bodies, including those the notice left out to stay within 8 KB. A write or invalidation counts from the session's next request on.",
        "An entry matches when it holds every word of query. A word also matches longer words it starts, so compaction finds compactions; Chinese, Japanese and Korean match exactly as written, from one character up. Nothing in query is an operator: AND, OR and NEAR are words like any other, and symbols such as quotes, * and - are not searched for. Words that a symbol joins, as in PICO_HOME, must stand next to each other in an entry.",
        "Answers total, the number of entries that match, and the best matches first, each as its ledger notice line, with session and its id before the time for an entry of another session.",
      ].join(" "),
      input: Schema.Struct({
        session: SessionId.annotate({
          description: "The session that asks; another session's entries name that session",
        }),
        query: Schema.String,
        limit: Schema.optionalKey(
          between(1, searchLimit.max).annotate({
            description: `Defaults to ${searchLimit.default}`,
          }),
        ),
        offset: Schema.optionalKey(between(0, Number.MAX_SAFE_INTEGER)),
      }),
      output: Schema.Struct({
        hits: Schema.Array(Hit),
        more: Schema.Boolean,
        total: between(0, Number.MAX_SAFE_INTEGER),
        text: Schema.String,
      }),
    }),
  },
});
