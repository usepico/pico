import * as Schema from "effect/Schema";
import { type Seq } from "@usepico/transcript/api";
import { AskData, askKind, type OpenAsk, type refusalReasons } from "./api.ts";

// What this reads of an entry, which the daemon reads from pico/transcript and the card from the
// entries of the window.
export interface Read {
  readonly seq: number;
  readonly kind: string;
  readonly key: string | null;
  readonly data: unknown;
}

// pico/rewind's entry: it hides every entry from its input up to itself.
const rewindKind = "rewind";
const isRewind = Schema.is(Schema.Struct({ input: Schema.Finite }));
const isNotice = Schema.is(Schema.Struct({ notice: Schema.Literal(true) }));
const decodeAsk = Schema.decodeUnknownOption(AskData);

export const kindsRead = [askKind, "input", rewindKind] as const;

const visible = (entries: ReadonlyArray<Read>) => {
  const ranges = entries.flatMap(({ seq, kind, data }) =>
    kind === rewindKind && isRewind(data) ? [{ from: data.input, to: seq }] : [],
  );
  return entries.filter(
    ({ seq, kind }) =>
      kind !== rewindKind && !ranges.some(({ from, to }) => from <= seq && seq < to),
  );
};

const asks = (entries: ReadonlyArray<Read>) =>
  entries.flatMap((entry) => {
    const data = entry.kind === askKind ? decodeAsk(entry.data) : undefined;
    return data?._tag === "Some"
      ? [{ seq: entry.seq as Seq, questions: data.value.questions, replaced: data.value.replaced }]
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

// The newest rewind after the ask, 0 when there is none. It goes into the id of the answer, so that
// an answer a rewind hid does not stand for the answer given after it.
export const newestRewind = (entries: ReadonlyArray<Read>, seq: number) =>
  entries.reduce(
    (newest, entry) => (entry.kind === rewindKind && entry.seq > seq ? entry.seq : newest),
    0,
  );

export type Standing =
  | { readonly _tag: "Open"; readonly ask: OpenAsk }
  | { readonly _tag: "Closed"; readonly reason: (typeof refusalReasons)[number] };

// Why the ask at seq does or does not take an answer. answer is the id of the input that answers
// it, which is there once it was answered.
export const standing = (entries: ReadonlyArray<Read>, seq: number, answer: string): Standing => {
  if (entries.some(({ kind, key }) => kind === "input" && key === answer))
    return { _tag: "Closed", reason: "answered" };
  const shown = visible(entries);
  const all = asks(shown);
  const ask = all.find((each) => each.seq === seq);
  if (ask === undefined) return { _tag: "Closed", reason: "rewound" };
  if (all.some((each) => each.seq > seq)) return { _tag: "Closed", reason: "replaced" };
  const open = openAsk(entries);
  return open?.seq === seq ? { _tag: "Open", ask: open } : { _tag: "Closed", reason: "moved-on" };
};
