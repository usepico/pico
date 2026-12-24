import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { ActionName } from "@usepico/kernel-api";
import { isForeign, LoopEntry } from "@usepico/loop/api";
import type { Entry, Seq } from "@usepico/transcript/api";
import { type Row, rowTypes } from "./api.ts";
import { outlineEntry } from "./outline.ts";

// The data of a seed row: the entry it stands for, less its seq, which the row's seqs hold, and its
// session.
export const SeedData = Schema.Struct({
  kind: Schema.String,
  key: Schema.NullOr(Schema.String),
  at: Schema.Finite,
  data: Schema.Json,
});

export const seedRows = (entries: ReadonlyArray<Entry>): ReadonlyArray<Row> =>
  entries.map((entry) => ({
    key: String(entry.seq),
    type: ActionName.make(rowTypes.entry),
    seqs: [entry.seq],
    data: { kind: entry.kind, key: entry.key, at: entry.at, data: entry.data },
  }));

// pico/conversation-ui/outline starts over at the first entry each time Daemon subscribes again, so an
// entry at or below the last seq is one the conversation holds already, maybe in full.
export const withEntries = (
  held: ReadonlyArray<Entry>,
  entries: ReadonlyArray<Entry>,
): ReadonlyArray<Entry> => {
  const last = held.at(-1)?.seq ?? Number.NEGATIVE_INFINITY;
  const fresh = entries.filter(({ seq }) => seq > last);
  return fresh.length === 0 ? held : [...held, ...fresh];
};

// The conversation with the content pico/conversation-ui/details answered in place of what the
// outline left out.
export const withDetails = (
  held: ReadonlyArray<Entry>,
  details: ReadonlyArray<Entry>,
): ReadonlyArray<Entry> => {
  const full = new Map(details.map((entry) => [entry.seq, entry]));
  return held.map((entry) => full.get(entry.seq) ?? entry);
};

const decodeSeed = Schema.decodeUnknownOption(SeedData);
const decodeLoop = Schema.decodeUnknownOption(LoopEntry);

// pico/loop's entry a seed row stands for, as the outline sent it or in full; undefined for another
// plugin's entry and for data neither schema reads.
const loopEntryOf = (seq: Seq, seed: typeof SeedData.Type) => {
  const entry = Option.getOrElse(outlineEntry(seed), () =>
    Option.getOrUndefined(decodeLoop({ seq, ...seed })),
  );
  return entry === undefined || ("seq" in entry && isForeign(entry)) ? undefined : entry;
};

type Item = {
  readonly key: string;
  readonly type: ActionName;
  readonly seqs: ReadonlyArray<Seq>;
  readonly data: Schema.Json;
};

interface Steps {
  readonly items: Array<Item>;
  readonly seqs: Array<Seq>;
  readonly openedAt: number;
  closedAt: number | null;
}

interface Call {
  readonly steps: Steps;
  readonly index: number;
  answered: boolean;
}

const row = (type: string, key: string, seqs: ReadonlyArray<Seq>, data: Schema.Json): Row => ({
  key,
  type: ActionName.make(type),
  seqs,
  data,
});

// pico/conversation-ui's init handler of the rows hook: it turns the seed rows of pico/loop's
// entries into its own rows and keeps every other row in place. An input is a user row, or stays a
// seed row when it carries a notice from a plugin; each text part of a model result is an
// assistant row, and its thinking and tool call parts, with each tool call's result, join the
// steps row of the work since the last row it did not fold. A switch of the model gets a
// model-switch row; the model entry pico/loop/create writes is no switch, and only it has a key. A
// run that ended Interrupted or Failed gets a run-end row; run-start, resume, archive, a run that
// ended Done and a model error show nothing, as the run-end row of a failed run holds its error. A
// tool result answers the first unanswered call with its id in the last reply that made a call with
// that id, as pico/loop pairs them, and stays a seed row when no such call waits for it.
export const foldRows = (rows: ReadonlyArray<Row>): ReadonlyArray<Row> => {
  const out: Array<Row | Steps> = [];
  let open: Steps | undefined;
  let previousAt: number | undefined;
  const waiting = new Map<string, Array<Call>>();
  const close = (at: number | undefined) => {
    if (open !== undefined && at !== undefined) open.closedAt = at;
    open = undefined;
  };
  const shown = (each: Row, at: number | undefined) => {
    close(at);
    out.push(each);
  };
  const step = (at: number, seq: Seq, item: Item) => {
    if (open === undefined) {
      open = { items: [], seqs: [], openedAt: previousAt ?? at, closedAt: null };
      out.push(open);
    }
    open.items.push(item);
    if (!open.seqs.includes(seq)) open.seqs.push(seq);
    return { steps: open, index: open.items.length - 1, answered: false };
  };
  for (const each of rows) {
    const seq = each.seqs[0];
    const seed =
      each.type === rowTypes.entry && seq !== undefined
        ? Option.getOrUndefined(decodeSeed(each.data))
        : undefined;
    if (seed === undefined || seq === undefined) {
      shown(each, previousAt);
      continue;
    }
    const at = seed.at;
    const entry = loopEntryOf(seq, seed);
    if (entry === undefined) shown(each, at);
    else if (entry.kind === "input")
      shown(
        entry.data.notice === true
          ? each
          : row(rowTypes.user, each.key, each.seqs, { text: entry.data.text }),
        at,
      );
    else if (entry.kind === "model") {
      if (seed.key === null) shown(row(rowTypes.modelSwitch, each.key, each.seqs, entry.data), at);
    } else if (entry.kind === "model-result") {
      if (entry.data._tag === "Reply") {
        const calls = new Map<string, Array<Call>>();
        const { content, images } = entry.data;
        content.forEach((part, index) => {
          const key = `${each.key}:${index}`;
          if (part.type === "text")
            shown(
              row(rowTypes.assistant, key, each.seqs, {
                text: part.text,
                ...(images !== undefined && { images }),
              }),
              at,
            );
          else if (part.type === "thinking")
            step(at, seq, row(rowTypes.thinking, key, each.seqs, Struct.omit(part, ["type"])));
          else {
            const call = step(
              at,
              seq,
              row(rowTypes.toolCall, key, each.seqs, {
                ...Struct.omit(part, ["type"]),
                result: null,
              }),
            );
            calls.set(part.id, [...(calls.get(part.id) ?? []), call]);
          }
        });
        for (const [id, made] of calls) waiting.set(id, made);
      }
    } else if (entry.kind === "tool-result") {
      const { call: id, ...result } = entry.data;
      const call = waiting.get(id)?.find(({ answered }) => !answered);
      const item = call?.steps.items[call.index];
      if (call === undefined || item === undefined) shown(each, at);
      else {
        call.answered = true;
        call.steps.items[call.index] = {
          ...item,
          seqs: [...item.seqs, seq],
          data: { ...(item.data as Record<string, Schema.Json>), result },
        };
        if (!call.steps.seqs.includes(seq)) call.steps.seqs.push(seq);
      }
    } else if (entry.kind === "run-end") {
      close(at);
      if (entry.data._tag !== "Done")
        out.push(
          row(
            rowTypes.runEnd,
            each.key,
            each.seqs,
            entry.data._tag === "Failed"
              ? { end: "Failed", error: entry.data.error }
              : { end: "Interrupted" },
          ),
        );
    }
    previousAt = at;
  }
  return out.map((each) =>
    "items" in each
      ? row(rowTypes.steps, each.items[0]?.key ?? "", each.seqs, {
          items: each.items,
          openedAt: each.openedAt,
          closedAt: each.closedAt,
        })
      : each,
  );
};

// One line of text for a row no plugin draws: the entry's kind and data for a seed row, else the
// row's type and data.
export const textOf = (row: Row): string => {
  const seed =
    row.type === rowTypes.entry ? Option.getOrUndefined(decodeSeed(row.data)) : undefined;
  return seed === undefined
    ? `${row.type}: ${JSON.stringify(row.data)}`
    : `${seed.kind}: ${JSON.stringify(seed.data)}`;
};
