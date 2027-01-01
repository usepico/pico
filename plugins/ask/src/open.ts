import * as Schema from "effect/Schema";
import { markerKind, rangesOf, visibilityOf } from "@usepico/rewind/api";
import { type Seq } from "@usepico/transcript/api";
import { AskData, askKind, type OpenAsk, type refusalReasons } from "./api.ts";

// What this reads of an entry, which the daemon reads from pico/transcript and the card from the
// entries of the window.
export interface Read {
  readonly seq: Seq;
  readonly kind: string;
  readonly key: string | null;
  readonly data: unknown;
}

const isNotice = Schema.is(Schema.Struct({ notice: Schema.Literal(true) }));
const decodeAsk = Schema.decodeUnknownOption(AskData);

export const kindsRead = [askKind, "input", markerKind] as const;

const visible = (entries: ReadonlyArray<Read>) => {
  const ranges = rangesOf(entries);
  return entries.filter(
    (entry) => entry.kind !== markerKind && visibilityOf(ranges, entry) !== "hidden",
  );
};

const asks = (entries: ReadonlyArray<Read>) =>
  entries.flatMap((entry) => {
    const data = entry.kind === askKind ? decodeAsk(entry.data) : undefined;
    return data?._tag === "Some"
      ? [{ seq: entry.seq, questions: data.value.questions, replaced: data.value.replaced }]
      : [];
  });

// The newest ask the conversation still shows, unless a message that is not a notice came after it:
// the user who sends one has moved on. A notice, an interrupt and a run's end leave it open.
export const openAsk = (entries: ReadonlyArray<Read>): OpenAsk | null => {
  const shown = visible(entries);
  const ask = asks(shown).at(-1);
  if (ask === undefined) return null;
  const moved = shown.some(
    ({ seq, kind, data }) => seq > ask.seq && kind === "input" && !isNotice(data),
  );
  return moved ? null : { seq: ask.seq, questions: ask.questions };
};

// 0 and the seq of each rewind after the ask, oldest first. The id of an answer holds one of them, so
// that an answer a rewind hid does not stand for the answer given after it.
export const rewindsAfter = (entries: ReadonlyArray<Read>, seq: number) => [
  0,
  ...entries.flatMap((entry) => (entry.kind === markerKind && entry.seq > seq ? [entry.seq] : [])),
];

// The input on the conversation that answers an ask, when there is one.
export const answerOf = (entries: ReadonlyArray<Read>, answers: ReadonlyArray<string>) =>
  visible(entries).find(
    ({ kind, key }) => kind === "input" && key !== null && answers.includes(key),
  );

export type Standing =
  | { readonly _tag: "Open"; readonly ask: OpenAsk }
  | { readonly _tag: "Closed"; readonly reason: (typeof refusalReasons)[number] };

// Why the ask at seq does or does not take an answer. answers are the ids an input that answers it
// can have, and one on the conversation means it was answered.
export const standing = (
  entries: ReadonlyArray<Read>,
  seq: number,
  answers: ReadonlyArray<string>,
): Standing => {
  if (answerOf(entries, answers) !== undefined) return { _tag: "Closed", reason: "answered" };
  const shown = visible(entries);
  const all = asks(shown);
  const ask = all.find((each) => each.seq === seq);
  if (ask === undefined) return { _tag: "Closed", reason: "rewound" };
  if (all.some((each) => each.seq > seq)) return { _tag: "Closed", reason: "replaced" };
  const open = openAsk(entries);
  return open?.seq === seq ? { _tag: "Open", ask: open } : { _tag: "Closed", reason: "moved-on" };
};
