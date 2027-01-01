import * as Schema from "effect/Schema";
import { ImageRef } from "@usepico/images/api";
import { ActionName, PluginName } from "@usepico/kernel-api";
import { ModelRef, Reply, ReplyError, ToolCallId } from "@usepico/models/api";
import { Entry, Seq } from "@usepico/transcript/api";
import { InputId } from "./input-id.ts";

export const SessionModel = Schema.Struct({ model: ModelRef });

export const Input = Schema.Struct({
  from: PluginName,
  text: Schema.String,
  images: Schema.optionalKey(Schema.Array(ImageRef)),
  notice: Schema.optionalKey(Schema.Literal(true)),
  start: Schema.optionalKey(Seq),
});

export const RunStart = Schema.Struct({});

export const ReplyEmbed = Schema.Struct({
  path: Schema.String.annotate({
    description:
      "The destination of the image syntax as the reply's markdown gives it: without angle brackets, its escapes and entities decoded, but neither percent-decoded nor resolved",
  }),
  type: ActionName,
  data: Schema.Json,
});
export type ReplyEmbed = typeof ReplyEmbed.Type;

const StartedAt = Schema.optionalKey(Schema.Int);

export const ModelResult = Schema.Union([
  Schema.Struct({
    ...Reply.fields,
    seen: Seq,
    startedAt: StartedAt,
    embeds: Schema.optionalKey(Schema.Array(ReplyEmbed)),
  }),
  Schema.Struct({ ...ReplyError.fields, seen: Seq, startedAt: StartedAt }),
]);
export type ModelResult = typeof ModelResult.Type;

export const Answer = Schema.Struct({
  failed: Schema.Boolean,
  text: Schema.String,
  action: Schema.optionalKey(ActionName),
  output: Schema.optionalKey(Schema.Json),
  images: Schema.optionalKey(Schema.Array(ImageRef)),
});

export const ToolResult = Schema.Struct({
  call: ToolCallId,
  ...Answer.fields,
  startedAt: StartedAt,
});
export type ToolResult = typeof ToolResult.Type;

export const Resume = Schema.Struct({});

const WaitForUser = Schema.Struct({ about: Schema.optionalKey(Schema.String) });

export const RunEnd = Schema.Union([
  Schema.TaggedStruct("Done", {}),
  Schema.TaggedStruct("WaitingForUser", {}),
  Schema.TaggedStruct("Interrupted", {}),
  Schema.TaggedStruct("Failed", { error: Schema.String }),
]);
export type RunEnd = typeof RunEnd.Type;
export const interrupted = { _tag: "Interrupted" } as const satisfies RunEnd;

export const Archive = Schema.Struct({
  archived: Schema.Boolean,
  since: Schema.optionalKey(Seq),
  deleting: Schema.optionalKey(Schema.Literal(true)),
});

export const OwnEntry = Schema.Union([
  Schema.Struct({ seq: Seq, kind: Schema.Literal("model"), data: SessionModel }),
  Schema.Struct({ seq: Seq, kind: Schema.Literal("input"), key: InputId, data: Input }),
  Schema.Struct({ seq: Seq, kind: Schema.Literal("run-start"), data: RunStart }),
  Schema.Struct({ seq: Seq, kind: Schema.Literal("model-result"), data: ModelResult }),
  Schema.Struct({ seq: Seq, kind: Schema.Literal("tool-result"), data: ToolResult }),
  Schema.Struct({ seq: Seq, kind: Schema.Literal("resume"), data: Resume }),
  Schema.Struct({ seq: Seq, kind: Schema.Literal("wait-for-user"), data: WaitForUser }),
  Schema.Struct({ seq: Seq, kind: Schema.Literal("run-end"), data: RunEnd }),
  Schema.Struct({ seq: Seq, kind: Schema.Literal("archive"), data: Archive }),
]);
export type OwnEntry = typeof OwnEntry.Type;

const ownKinds: ReadonlySet<string> = new Set(
  OwnEntry.members.map(({ fields }) => fields.kind.literal),
);

export const isOwnKind = (kind: string) => ownKinds.has(kind);

// Without the brand an own entry such as an input also has this type, and isForeign could not
// narrow an entry to the own variants.
export const ForeignEntry = Schema.Struct({
  seq: Seq,
  kind: Entry.fields.kind
    .check(
      Schema.makeFilter((kind: string) => !isOwnKind(kind), {
        expected: "a kind pico/loop does not write",
      }),
    )
    .pipe(Schema.brand("ForeignKind")),
  key: Entry.fields.key,
  data: Entry.fields.data,
});
export type ForeignEntry = typeof ForeignEntry.Type;

export const LoopEntry = Schema.Union([...OwnEntry.members, ForeignEntry]);
export type LoopEntry = typeof LoopEntry.Type;

export const isForeign = (entry: LoopEntry): entry is ForeignEntry => !isOwnKind(entry.kind);

export const newEntry = {
  model: (model: ModelRef) => ({ kind: "model", key: "model", data: { model } }) as const,
  switchedModel: (model: ModelRef) => ({ kind: "model", data: { model } }) as const,
  input: (id: InputId, input: typeof Input.Type) =>
    ({ kind: "input", key: id, data: input }) as const,
  runStart: { kind: "run-start", data: {} },
  modelResult: (result: ModelResult) => ({ kind: "model-result", data: result }) as const,
  toolResult: (result: ToolResult) => ({ kind: "tool-result", data: result }) as const,
  resume: { kind: "resume", data: {} },
  waitForUser: (about: string | null) =>
    ({ kind: "wait-for-user", data: about === null ? {} : { about } }) as const,
  runEnd: (end: RunEnd) => ({ kind: "run-end", data: end }) as const,
  archive: (archived: boolean, since?: Seq) =>
    ({
      kind: "archive",
      data: since === undefined ? { archived } : { archived, since },
    }) as const,
  deleting: { kind: "archive", data: { archived: true, deleting: true } },
} as const;
