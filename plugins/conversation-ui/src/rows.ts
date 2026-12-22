import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ActionName } from "@usepico/kernel-api";
import { isForeign, LoopEntry } from "@usepico/loop/api";
import type { Entry, Seq } from "@usepico/transcript/api";
import { type Row, rowTypes } from "./api.ts";

// The data of a seed row: the entry it stands for, less its seq, which the row's seqs hold, and its
// session.
export const SeedData = Schema.Struct({
  kind: Schema.String,
  key: Schema.NullOr(Schema.String),
  at: Schema.Number,
  data: Schema.Json,
});

export const seedRows = (entries: ReadonlyArray<Entry>): ReadonlyArray<Row> =>
  entries.map((entry) => ({
    key: String(entry.seq),
    type: ActionName.make(rowTypes.entry),
    seqs: [entry.seq],
    data: { kind: entry.kind, key: entry.key, at: entry.at, data: entry.data },
  }));

// pico/transcript/follow starts over at the first entry each time Daemon subscribes again, also in
// the middle of a group of entries, so an entry at or below the last seq before it is one the
// conversation holds already.
export const withEntries = (
  held: ReadonlyArray<Entry>,
  entries: ReadonlyArray<Entry>,
): ReadonlyArray<Entry> => {
  let last = held.at(-1)?.seq ?? Number.NEGATIVE_INFINITY;
  const fresh = entries.filter(({ seq }) => {
    if (seq <= last) return false;
    last = seq;
    return true;
  });
  return fresh.length === 0 ? held : [...held, ...fresh];
};

const decodeSeed = Schema.decodeUnknownOption(SeedData);
const decodeLoop = Schema.decodeUnknownOption(LoopEntry);

type Item = {
  readonly key: string;
  readonly type: ActionName;
  readonly seqs: ReadonlyArray<Seq>;
  readonly data: Schema.Json;
};

interface Steps {
  readonly at: number;
  readonly items: Array<Item>;
  readonly seqs: Array<Seq>;
  openedAt: number;
  closedAt: number | null;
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
// steps row of the work since the last user or assistant row. A run that ended Interrupted or
// Failed gets a run-end row; run-start, model, resume, archive, a run that ended Done and a model
// error show nothing, as the run-end row of a failed run holds its error.
export const foldRows = (rows: ReadonlyArray<Row>): ReadonlyArray<Row> => {
  const out: Array<Row | Steps> = [];
  let open: Steps | undefined;
  let previousAt: number | undefined;
  const close = (at: number) => {
    if (open !== undefined) open.closedAt = at;
    open = undefined;
  };
  const step = (at: number, seq: Seq, item: Item) => {
    if (open === undefined) {
      open = { at, items: [], seqs: [], openedAt: previousAt ?? at, closedAt: null };
      out.push(open);
    }
    open.items.push(item);
    if (!open.seqs.includes(seq)) open.seqs.push(seq);
  };
  for (const each of rows) {
    const seq = each.seqs[0];
    const seed =
      each.type === rowTypes.entry && seq !== undefined
        ? Option.getOrUndefined(decodeSeed(each.data))
        : undefined;
    if (seed === undefined || seq === undefined) {
      out.push(each);
      continue;
    }
    const at = seed.at;
    const entry = Option.getOrUndefined(decodeLoop({ seq, ...seed }));
    if (entry === undefined || isForeign(entry)) out.push(each);
    else if (entry.kind === "input") {
      close(at);
      out.push(
        entry.data.notice === true
          ? each
          : row(rowTypes.user, each.key, each.seqs, { text: entry.data.text }),
      );
    } else if (entry.kind === "model-result") {
      if (entry.data._tag === "Reply")
        entry.data.content.forEach((part, index) => {
          const key = `${each.key}:${index}`;
          if (part.type === "text") {
            close(at);
            out.push(row(rowTypes.assistant, key, each.seqs, { text: part.text }));
          } else if (part.type === "thinking")
            step(at, seq, row(rowTypes.thinking, key, each.seqs, { text: part.text }));
          else
            step(
              at,
              seq,
              row(rowTypes.toolCall, key, each.seqs, {
                id: part.id,
                name: part.name,
                input: part.input,
                result: null,
              }),
            );
        });
    } else if (entry.kind === "tool-result") {
      const steps = out.findLast(
        (each): each is Steps =>
          "items" in each &&
          each.items.some(
            (item) =>
              item.type === rowTypes.toolCall &&
              typeof item.data === "object" &&
              item.data !== null &&
              "id" in item.data &&
              item.data.id === entry.data.call,
          ),
      );
      const at = steps?.items.findIndex(
        (item) =>
          typeof item.data === "object" &&
          item.data !== null &&
          "id" in item.data &&
          item.data.id === entry.data.call,
      );
      const call = at === undefined ? undefined : steps?.items[at];
      if (steps === undefined || at === undefined || call === undefined) out.push(each);
      else {
        steps.items[at] = {
          ...call,
          seqs: [...call.seqs, seq],
          data: {
            ...(call.data as Record<string, Schema.Json>),
            result: { failed: entry.data.failed, text: entry.data.text },
          },
        };
        if (!steps.seqs.includes(seq)) steps.seqs.push(seq);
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
