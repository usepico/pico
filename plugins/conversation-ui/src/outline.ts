import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { Input, ModelResult, ReplyEmbed, ToolResult } from "@usepico/loop/api";
import { CallPart, ReplyPart } from "@usepico/models/api";
import type { Entry } from "@usepico/transcript/api";

const [Text, Thinking] = ReplyPart.members;

const OutlinePart = Schema.Union([
  Text,
  Thinking.mapFields(Struct.omit(["text"])),
  CallPart.mapFields(Struct.omit(["input"])),
]);

// The first line with text of a notice's text, and the lines after it unless they are all blank.
export const splitNotice = (text: string) => {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.trim() !== "");
  if (start < 0) return { first: undefined, rest: undefined };
  const rest = lines.slice(start + 1).join("\n");
  return { first: lines[start], rest: rest.trim() === "" ? undefined : rest };
};

// The three kinds pico/conversation-ui/outline shortens. A field that did not cross is absent, never
// blank, so an empty thinking text is not taken for one that was left out, and a notice with no
// text is one whose text has more after its first line.
const OutlineEntry = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("model-result"),
    data: Schema.TaggedStruct("Reply", {
      content: Schema.Array(OutlinePart),
      embeds: Schema.optionalKey(Schema.Array(ReplyEmbed)),
    }),
  }),
  Schema.Struct({
    kind: Schema.Literal("tool-result"),
    data: ToolResult.mapFields(Struct.pick(["call", "failed"])),
  }),
  Schema.Struct({
    kind: Schema.Literal("input"),
    data: Schema.Struct({
      ...Struct.omit(Input.fields, ["text", "notice"]),
      notice: Schema.Literal(true),
      firstLine: Schema.String,
    }),
  }),
]);

const FullEntry = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("model-result"), data: ModelResult }),
  Schema.Struct({ kind: Schema.Literal("tool-result"), data: ToolResult }),
  Schema.Struct({ kind: Schema.Literal("input"), data: Input }),
]);

type Kinded = Pick<Entry, "kind" | "data">;

const decodeOutline = Schema.decodeUnknownOption(OutlineEntry, { onExcessProperty: "error" });
const decodeFull = Schema.decodeUnknownOption(FullEntry);

export const outlineEntry = ({ kind, data }: Kinded) => decodeOutline({ kind, data });

export const isOutlined = (entry: Kinded) => Option.isSome(outlineEntry(entry));

const outlinedPart = (part: ReplyPart): (typeof OutlinePart)["Type"] => {
  if (part.type === "text") return part;
  if (part.type === "thinking") return { type: part.type };
  return { type: part.type, id: part.id, name: part.name };
};

// The entry as pico/conversation-ui/outline sends it.
export const outlined = (entry: Entry): Entry => {
  const own = Option.getOrUndefined(decodeFull(entry));
  if (own?.kind === "input") {
    const { text, notice, ...rest } = own.data;
    const { first, rest: more } = splitNotice(text);
    return notice === true && first !== undefined && more !== undefined
      ? { ...entry, data: { ...rest, notice, firstLine: first } }
      : entry;
  }
  if (own?.kind === "tool-result") {
    const { call, failed } = own.data;
    return { ...entry, data: { call, failed } };
  }
  if (own?.data._tag === "Reply") {
    const { _tag, content, embeds } = own.data;
    return {
      ...entry,
      data: { _tag, content: content.map(outlinedPart), ...(embeds !== undefined && { embeds }) },
    };
  }
  return entry;
};

// The entry as pico/conversation-ui/details answers it.
export const withoutNative = (entry: Entry): Entry =>
  entry.kind === "model-result" && Predicate.hasProperty(entry.data, "native")
    ? { ...entry, data: Struct.omit(entry.data, ["native"]) }
    : entry;
