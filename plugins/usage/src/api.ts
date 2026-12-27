import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, ActionName, Actions, Hook, Plugin, PluginName } from "@usepico/kernel-api";
import { ModelRef, Usage } from "@usepico/models/api";
import { Seq, SessionId, TranscriptApi } from "@usepico/transcript/api";

export const UsageRecord = Schema.Struct({
  id: Schema.NonEmptyString,
  at: Schema.Int.annotate({
    description:
      "When the source plugin recorded the request, in ms since the epoch; a slow reply hook can make it later than the reply",
  }),
  session: Schema.optionalKey(SessionId),
  cwd: Schema.optionalKey(Schema.String),
  purpose: Schema.NonEmptyString.annotate({
    description: "What the request was for, such as chat or aside",
  }),
  model: ModelRef,
  usage: Usage,
});
export type UsageRecord = typeof UsageRecord.Type;
export const UsageRecords = Schema.Array(UsageRecord);

export const readUsage = Action.define({
  description:
    "Read the model requests a plugin knows of, for pico/usage. after is the id of the last record the caller holds, null for the first read. Answers the records after it in this plugin's own order, a page at a time, and [] only when none follow: a plugin that skips entries holding no usage, such as those of a request that failed, reads on past them until it finds a record or runs out. A record's id is unique in the plugin, is never reused and its record never changes, so the last id of a page is the next after. A record leaves out session and cwd when the request belonged to no session. Answers what the plugin has already accepted, so a plugin that records a request in the background waits for the writes it has started before it reads, or a request that ended just before the call can be missed. Takes no other input, so a caller that reads twice with the same after gets the same page unless the plugin recorded more since.",
  timeout: Duration.seconds(30),
  input: Schema.Struct({ after: Schema.NullOr(Schema.NonEmptyString) }),
  output: UsageRecords,
});

export const groups = ["day", "session", "cwd", "source", "purpose", "model"] as const;
export const Group = Schema.Literals(groups);
export type Group = typeof Group.Type;

const Row = Schema.Struct({
  day: Schema.optionalKey(Schema.String),
  session: Schema.optionalKey(Schema.NullOr(SessionId)),
  cwd: Schema.optionalKey(Schema.NullOr(Schema.String)),
  source: Schema.optionalKey(PluginName),
  purpose: Schema.optionalKey(Schema.String),
  model: Schema.optionalKey(ModelRef),
  requests: Schema.Int,
  usage: Usage,
});

export const UsageApi = Plugin.api("pico/usage", {
  actions: {
    report: Action.define({
      description:
        "Count and sum the model requests of every source, grouped by the fields in by. Reads each source first, so a request that ended before the call is in the answer; a source that cannot be read is named in failed and the rows hold the others and what it gave earlier. from is inclusive and to exclusive, in ms since the epoch, each unbounded when left out. A row holds a field for each group in by and none for the others: day as YYYY-MM-DD in timeZone, an IANA name that defaults to UTC and only matters to day; session and cwd as null for requests that belonged to no session; model as provider, model and effort. Rows are ordered by those fields, and by [] answers one row with the total, or none when no request is in range. Fails for a timeZone that is not an IANA name, or a from after to. The first call after pico/usage was off reads every request it missed, which can take minutes: when it times out, call it again and it goes on.",
      timeout: Duration.minutes(5),
      input: Schema.Struct({
        from: Schema.optionalKey(Schema.Int),
        to: Schema.optionalKey(Schema.Int),
        by: Schema.optionalKey(Schema.Array(Group)),
        timeZone: Schema.optionalKey(Schema.NonEmptyString),
      }),
      output: Schema.Struct({
        rows: Schema.Array(Row),
        failed: Schema.Array(Schema.Struct({ source: PluginName, message: Schema.String })),
      }),
    }),
  },
  hooks: {
    sources: Hook.define({
      description:
        "Runs each time pico/usage reads, to collect the read actions of the plugins that know of model requests. The value starts as []. An extend handler returns the list it received with the name of its plugin's read action added, an action built from readUsage. A plugin that is off adds nothing, so its requests are read when it is on again, except those of a session deleted meanwhile: only the plugin can read them, and the delete does not wait for it. A handler fails only when it cannot tell whether its plugin has a source, and then the report or the delete that ran the hook fails.",
      value: Schema.Array(ActionName),
      onFailure: "fail",
    }),
  },
});

const pageSize = 100;

type NewRecord = Pick<UsageRecord, "purpose" | "model" | "usage">;

// For a source whose records are the entries of one kind: pages through the entries after the id
// by seq, so a page of entries that hold no usage does not read as the end.
export const recordsFromEntries = (
  kind: string,
  after: string | null,
  recordOf: (data: Schema.Json) => NewRecord | undefined,
) =>
  Effect.gen(function* () {
    let position = Seq.make(after === null ? 0 : Number(after));
    for (;;) {
      const page = yield* Actions.call(TranscriptApi.actions.across, {
        kind,
        after: position,
        limit: pageSize,
      });
      const records = page.flatMap(({ seq, at, session, cwd, data }): Array<UsageRecord> => {
        const record = recordOf(data);
        return record === undefined ? [] : [{ id: String(seq), at, session, cwd, ...record }];
      });
      const last = page.at(-1);
      if (records.length > 0 || last === undefined || page.length < pageSize) return records;
      position = last.seq;
    }
  });
