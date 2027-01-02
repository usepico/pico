import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { completionKind } from "@usepico/completion/api";
import { ActionName } from "@usepico/kernel-api";
import { isForeign, LoopEntry, noTurn, turnAfter } from "@usepico/loop/api";
import { titleKind } from "@usepico/titles/api";
import type { Entry, Seq } from "@usepico/transcript/api";
import { type Row, rowTypes, SeedData } from "./api.ts";
import { outlineEntry } from "./outline.ts";

export const seedRows = (entries: ReadonlyArray<Entry>): ReadonlyArray<Row> =>
  entries.map((entry) => ({
    key: String(entry.seq),
    type: ActionName.make(rowTypes.entry),
    seqs: [entry.seq],
    data: { kind: entry.kind, key: entry.key, at: entry.at, data: entry.data },
  }));

const decodeFields = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Json));

export const withBase = (rows: ReadonlyArray<Row>, base: string | null): ReadonlyArray<Row> =>
  base === null
    ? rows
    : rows.map((row) => {
        if (row.type !== rowTypes.assistant) return row;
        const fields = Option.getOrUndefined(decodeFields(row.data));
        return fields === undefined ? row : { ...row, data: { ...fields, base } };
      });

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

type Seen = Exclude<ReturnType<typeof loopEntryOf>, undefined>;
type Cut = Extract<Seen, { readonly data: { readonly firstLine: string } }>;

const isCut = (entry: Seen): entry is Cut => entry.kind === "input" && "firstLine" in entry.data;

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
// entries into its own rows and keeps every other row in place. An input is a user row, or a notice
// row when it carries a notice from a plugin; each text part of a model result is an
// assistant row with the time of the result and whether it is the last text of a run that has
// ended, and its thinking and tool call parts, with each tool call's result, join the
// steps row of the work since the last row it did not fold. A switch of the model gets a
// model-switch row; the model entry pico/loop/create writes is no switch, and only it has a key. A
// run that ended Interrupted or Failed gets a run-end row, and so does the newest run that ended
// WaitingForUser, until a message that is not a notice follows its wait-for-user entry; run-start,
// resume, wait-for-user, archive, a run that ended Done, a model error, a completion entry and
// pico/titles' title entry show nothing, as the run-end row of a failed run holds its error. A tool
// result answers the first unanswered call with its id in the last reply that made a call with
// that id, as pico/loop pairs them, and stays a seed row when no such call waits for it.
export const foldRows = (rows: ReadonlyArray<Row>): ReadonlyArray<Row> => {
  const out: Array<Row | Steps> = [];
  let open: Steps | undefined;
  let previousAt: number | undefined;
  let turn = noTurn;
  let waitingRow: Row | undefined;
  let lastText: { readonly row: Row; readonly data: Record<string, Schema.Json> } | undefined;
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
  // A message is keyed by the message before it on the line, so the row, and the pager in it, stays while the
  // window turns to another version of the message.
  let previousMessage = "first";
  const placeKey = (seq: Seq | undefined) => {
    const key = `after ${previousMessage}`;
    previousMessage = String(seq);
    return key;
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
    if (seed.kind === completionKind) continue;
    if (seed.kind === titleKind) continue;
    const at = seed.at;
    const entry = loopEntryOf(seq, seed);
    if (entry !== undefined && !isCut(entry)) turn = turnAfter(turn, entry);
    if (entry === undefined) shown(each, at);
    else if (entry.kind === "input") {
      if (entry.data.notice !== true) {
        if (waitingRow !== undefined) out.splice(out.indexOf(waitingRow), 1);
        waitingRow = undefined;
      }
      shown(
        entry.data.notice === true
          ? row(
              rowTypes.notice,
              each.key,
              each.seqs,
              isCut(entry)
                ? Struct.pick(entry.data, ["from", "firstLine", "start"])
                : Struct.pick(entry.data, ["from", "text", "start"]),
            )
          : row(rowTypes.user, placeKey(each.seqs[0]), each.seqs, {
              ...Struct.pick(entry.data, ["text", "images"]),
              at,
            }),
        at,
      );
    } else if (entry.kind === "model") {
      if (seed.key === null) shown(row(rowTypes.modelSwitch, each.key, each.seqs, entry.data), at);
    } else if (entry.kind === "model-result") {
      if (entry.data._tag === "Reply") {
        const calls = new Map<string, Array<Call>>();
        const embeds = Struct.pick(entry.data, ["embeds"]);
        entry.data.content.forEach((part, index) => {
          const key = `${each.key}:${index}`;
          if (part.type === "text") {
            const data = { text: part.text, ...embeds, at };
            const text = row(rowTypes.assistant, key, each.seqs, { ...data, last: false });
            lastText = { row: text, data };
            shown(text, at);
          } else if (part.type === "thinking")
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
    } else if (entry.kind === "run-start") {
      lastText = undefined;
    } else if (entry.kind === "run-end") {
      close(at);
      if (lastText !== undefined) {
        const { row: text, data } = lastText;
        out[out.lastIndexOf(text)] = row(rowTypes.assistant, text.key, text.seqs, {
          ...data,
          last: true,
        });
        lastText = undefined;
      }
      if (entry.data._tag === "WaitingForUser") {
        if (turn.waiting === seq) {
          if (waitingRow !== undefined) out.splice(out.indexOf(waitingRow), 1);
          waitingRow = row(rowTypes.runEnd, each.key, each.seqs, { end: "WaitingForUser" });
          out.push(waitingRow);
        }
      } else if (entry.data._tag !== "Done")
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
