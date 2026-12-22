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
        "Read one version of the session's ledger entries, by the number the ledger notice shows after #: its key, summary and body, when it has one. Fails when the session has no such version, and for a version ledger_invalidate wrote, which holds no text.",
      input: Schema.Struct({ session: SessionId, version: Version }),
      output: Schema.Struct({
        key: Schema.String,
        summary: Schema.String,
        body: Schema.optionalKey(Schema.String),
      }),
    }),
  },
});
