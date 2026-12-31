import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  Action,
  ActionName,
  type ActionFailed,
  Actions,
  Hook,
  Plugin,
  PluginName,
  type Uses,
} from "@usepico/kernel-api";
import { ModelRef, Usage } from "@usepico/models/api";
import { Seq, SessionId, TranscriptApi } from "@usepico/transcript/api";

const Id = Schema.NonEmptyString.annotate({
  description:
    "Unique among the records of one plugin's read action of this kind, never reused, and its record never changes",
});
const At = Schema.Int.annotate({ description: "In ms since the epoch" });
const StartedAt = Schema.NullOr(Schema.Int).annotate({
  description:
    "When the work began, in ms since the epoch; null when the plugin does not know, which is the case for entries written before it recorded the time",
});

export const InputRecord = Schema.Struct({
  id: Id,
  session: SessionId,
  at: At,
  from: PluginName,
  notice: Schema.Boolean,
});
export type InputRecord = typeof InputRecord.Type;

export const RunRecord = Schema.Struct({
  id: Id,
  session: SessionId,
  startedAt: StartedAt,
  endedAt: At,
  end: Schema.NonEmptyString.annotate({
    description: "The outcome tag of the run's end, such as Done or Interrupted",
  }),
});
export type RunRecord = typeof RunRecord.Type;

const requestFields = {
  id: Id,
  session: Schema.optionalKey(SessionId),
  startedAt: StartedAt,
  at: At,
  purpose: Schema.NonEmptyString.annotate({
    description: "What the request was for, such as chat or aside",
  }),
  model: ModelRef,
};

export const RequestRecord = Schema.Union([
  Schema.Struct({ ...requestFields, usage: Usage, error: Schema.Null }),
  Schema.Struct({
    ...requestFields,
    usage: Schema.Null,
    error: Schema.NonEmptyString.annotate({
      description: "The tag of the error the provider answered",
    }),
  }),
]);
export type RequestRecord = typeof RequestRecord.Type;

export const ToolRecord = Schema.Struct({
  id: Id,
  session: SessionId,
  startedAt: StartedAt,
  at: At,
  action: Schema.NullOr(ActionName).annotate({
    description: "The action the tool call ran, null when the call was lost or resumed",
  }),
  failed: Schema.Boolean,
});
export type ToolRecord = typeof ToolRecord.Type;

export const kinds = ["input", "run", "request", "tool"] as const;
export const Kind = Schema.Literals(kinds);
export type Kind = typeof Kind.Type;

const readOf = <
  S extends typeof InputRecord | typeof RunRecord | typeof RequestRecord | typeof ToolRecord,
>(
  what: string,
  record: S,
) =>
  Action.define({
    description: `Read the ${what} records a plugin knows of, for pico/stats. after is the id of the last record the caller holds, null for the first read. Answers the records after it in this plugin's own order, a page at a time, and [] only when none follow. A record's id is unique in the plugin's action, is never reused and its record never changes, so the last id of a page is the next after. Answers what the plugin has already accepted, so a plugin that records in the background waits for the writes it has started before it reads, or a record just made can be missed. Takes no other input, so a caller that reads twice with the same after gets the same page unless the plugin recorded more since.`,
    timeout: Duration.seconds(30),
    input: Schema.Struct({ after: Schema.NullOr(Schema.NonEmptyString) }),
    output: Schema.Array(record),
  });

export const readInputs = readOf("input", InputRecord);
export const readRuns = readOf("run", RunRecord);
export const readRequests = readOf("request", RequestRecord);
export const readTools = readOf("tool", ToolRecord);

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

export const StatsApi = Plugin.api("pico/stats", {
  actions: {
    report: Action.define({
      description:
        "Count and sum the model requests that got a reply, of every source, grouped by the fields in by; a failed request is not counted. Reads each source first, so a request that ended before the call is in the answer; a source that cannot be read is named in failed and the rows hold the others and what it gave earlier. from is inclusive and to exclusive, in ms since the epoch, each unbounded when left out. A row holds a field for each group in by and none for the others: day as YYYY-MM-DD in timeZone, an IANA name that defaults to UTC and only matters to day; session and cwd as null for requests that belonged to no session; model as provider, model and effort. Rows are ordered by those fields, and by [] answers one row with the total, or none when no request is in range. session keeps only the requests recorded under exactly that session id, whatever their purpose, those of replies rewound since included, and none recorded under its child sessions. usage.cost in a row is the sum of the costs stored with its requests, and is absent when any request in the row has none, because the sum would understate. Fails for a timeZone that is not an IANA name, or a from after to. The first call after pico/stats was off reads every record it missed, which can take minutes: when it times out, call it again and it goes on.",
      timeout: Duration.minutes(5),
      input: Schema.Struct({
        from: Schema.optionalKey(Schema.Int),
        to: Schema.optionalKey(Schema.Int),
        by: Schema.optionalKey(Schema.Array(Group)),
        timeZone: Schema.optionalKey(Schema.NonEmptyString),
        session: Schema.optionalKey(SessionId),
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
        "Runs when pico starts, to note which plugins are sources, and each time pico/stats reads, to collect the read actions of the plugins that know of records. The value starts as []. An extend handler returns the list it received with one item added for each kind its plugin records: the kind and its plugin's read action, an action built from readInputs, readRuns, readRequests or readTools. A plugin that is off adds nothing, so what it recorded is read when it is on again, except for a session deleted meanwhile: only the plugin can read its entries, and the delete does not wait for it. A handler fails only when it cannot tell whether its plugin has a source, and then the report or the delete that ran the hook fails; at start the failure is logged and pico goes on.",
      value: Schema.Array(Schema.Struct({ kind: Kind, action: ActionName })),
      onFailure: "fail",
    }),
  },
});

const pageSize = 100;

type Entry = (typeof TranscriptApi.actions.across.output.Type)[number];

// For a source whose records are the entries of one kind: pages through the entries after the id
// by seq, so a page of entries that make no record does not read as the end.
export const recordsFromEntries = <A extends { readonly id: string }>(
  kind: string,
  after: string | null,
  recordOf: (
    entry: Entry,
  ) => Effect.Effect<
    Omit<A, "id"> | undefined,
    ActionFailed,
    Actions | Uses<typeof TranscriptApi.name>
  >,
) =>
  Effect.gen(function* () {
    let position = Seq.make(after === null ? 0 : Number(after));
    for (;;) {
      const page = yield* Actions.call(TranscriptApi.actions.across, {
        kind,
        after: position,
        limit: pageSize,
      });
      const records: Array<A> = [];
      for (const entry of page) {
        const record = yield* recordOf(entry);
        if (record !== undefined) records.push({ id: String(entry.seq), ...record } as A);
      }
      const last = page.at(-1);
      if (records.length > 0 || last === undefined || page.length < pageSize) return records;
      position = last.seq;
    }
  });
