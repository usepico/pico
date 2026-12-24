import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { ModelResult, ReplyImage, ToolResult } from "@usepico/loop/api";
import { CallPart, ReplyPart } from "@usepico/models/api";
import type { Entry } from "@usepico/transcript/api";

const [Text, Thinking] = ReplyPart.members;

const OutlinePart = Schema.Union([
  Text,
  Thinking.mapFields(Struct.omit(["text"])),
  CallPart.mapFields(Struct.omit(["input"])),
]);

// The two kinds pico/conversation-ui/outline shortens. A field that did not cross is absent, never
// blank, so an empty thinking text is not taken for one that was left out.
const OutlineEntry = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("model-result"),
    data: Schema.TaggedStruct("Reply", {
      content: Schema.Array(OutlinePart),
      images: Schema.optionalKey(Schema.Array(ReplyImage)),
    }),
  }),
  Schema.Struct({
    kind: Schema.Literal("tool-result"),
    data: ToolResult.mapFields(Struct.pick(["call", "failed"])),
  }),
]);

const FullEntry = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("model-result"), data: ModelResult }),
  Schema.Struct({ kind: Schema.Literal("tool-result"), data: ToolResult }),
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
  if (own?.kind === "tool-result") {
    const { call, failed } = own.data;
    return { ...entry, data: { call, failed } };
  }
  if (own?.data._tag === "Reply") {
    const { _tag, content, images } = own.data;
    return {
      ...entry,
      data: { _tag, content: content.map(outlinedPart), ...(images !== undefined && { images }) },
    };
  }
  return entry;
};

// The entry as pico/conversation-ui/details answers it.
export const withoutNative = (entry: Entry): Entry =>
  entry.kind === "model-result" && Predicate.hasProperty(entry.data, "native")
    ? { ...entry, data: Struct.omit(entry.data, ["native"]) }
    : entry;
