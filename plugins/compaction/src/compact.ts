import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { type Message, ModelsApi } from "@usepico/models/api";
import { type Entry, Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import type { DropReason } from "./api.ts";
import { type Compaction, compactionKind, isCompaction } from "./entry.ts";
import { added, callsOf, refused, summarizeText, textOf, userMessage } from "./prompt.ts";

type Rendered = Exclude<typeof LoopApi.actions.render.output.Type, { readonly _tag: "NoSession" }>;

// pico/rewind's entry: its later requests leave out every entry from input up to the entry.
const rewindKind = "rewind";
const isRewind = Schema.is(Schema.Struct({ input: Seq }));

const reply = (rendered: Rendered, messages: ReadonlyArray<Message>) =>
  Effect.gen(function* () {
    const answer = yield* Actions.call(ModelsApi.actions.reply, {
      model: rendered.model,
      system: rendered.system,
      tools: rendered.tools,
      messages,
      cacheKey: rendered.cacheKey,
    });
    if (answer._tag === "Error")
      return yield* ActionFailed.failed(`the model call failed: ${answer.error.message}`);
    return answer;
  });

const summarize = (rendered: Rendered) =>
  Effect.gen(function* () {
    const messages = [...rendered.messages, userMessage(summarizeText)];
    const first = yield* reply(rendered, messages);
    const last =
      callsOf(first).length === 0
        ? first
        : yield* reply(rendered, [...messages, ...refused(first)]);
    const summary = textOf(last);
    if (summary.trim() === "")
      return yield* ActionFailed.failed("the model wrote no summary, so nothing was written");
    return { summary, usage: last === first ? first.usage : added(first.usage, last.usage) };
  });

const kinds = (values: readonly [string, ...Array<string>]) =>
  ({ _tag: "In", field: "kind", values }) as const;

const read = (input: typeof TranscriptApi.actions.read.input.Type) =>
  Actions.call(TranscriptApi.actions.read, input);

const marksIn = (session: SessionId, after: Seq | null, before?: Seq) =>
  Effect.gen(function* () {
    const marks: Array<Entry> = [];
    while (true) {
      const from = marks.at(-1)?.seq ?? after;
      const page = yield* read({
        session,
        where: kinds([rewindKind, compactionKind]),
        ...(from === null ? {} : { after: from }),
        ...(before === undefined ? {} : { before }),
      });
      if (page.entries.length === 0) return { marks, last: page.last };
      marks.push(...page.entries);
    }
  });

const hiderOf = (marks: ReadonlyArray<Entry>) => {
  const ranges = marks.flatMap(({ seq, kind, data }) =>
    kind === rewindKind && isRewind(data) ? [{ from: data.input, to: seq }] : [],
  );
  return (seq: Seq) => ranges.some(({ from, to }) => from <= seq && seq < to);
};

// Whether the render up to through, as pico/rewind shows it, holds a model result after its
// newest compaction entry.
const repliedSinceCompaction = (session: SessionId, through: Seq) =>
  Effect.gen(function* () {
    const until = Seq.make(through + 1);
    const { marks } = yield* marksIn(session, null, until);
    const hidden = hiderOf(marks);
    const newest = marks.findLast(
      ({ seq, kind, data }) => kind === compactionKind && isCompaction(data) && !hidden(seq),
    );
    let before = until;
    while (true) {
      const { entries } = yield* read({
        session,
        where: kinds(["model-result"]),
        ...(newest === undefined ? {} : { after: newest.seq }),
        before,
        order: "desc",
      });
      if (entries.some(({ seq }) => !hidden(seq))) return true;
      const oldest = entries.at(-1);
      if (oldest === undefined) return false;
      before = oldest.seq;
    }
  });

const dropReason = (marks: ReadonlyArray<Entry>, through: Seq): DropReason | undefined =>
  marks.some(({ kind, data }) => kind === rewindKind && isRewind(data) && data.input <= through)
    ? "Rewound"
    : marks.some(({ kind }) => kind === compactionKind)
      ? "Superseded"
      : undefined;

const dropped = (reason: DropReason) => ({ _tag: "Dropped", reason }) as const;

// Writes compaction unless a rewind or compaction entry came after started, the session's last
// seq before the render.
const write = (session: SessionId, started: Seq | null, compaction: Compaction) =>
  Effect.gen(function* () {
    while (true) {
      const { marks, last } = yield* marksIn(session, started);
      const reason = dropReason(marks, compaction.upTo);
      if (reason !== undefined) return dropped(reason);
      const written = yield* Actions.call(TranscriptApi.actions.write, {
        session,
        entries: [{ kind: compactionKind, data: compaction }],
        expect: { last },
      });
      switch (written._tag) {
        case "Written":
          return { _tag: "Compacted", upTo: compaction.upTo } as const;
        case "NoSession":
          return dropped("Deleted");
        case "Conflict":
          continue;
        case "Duplicate":
          return yield* Effect.die(
            "the transcript took a compaction entry, which has no key, as a duplicate",
          );
      }
    }
  });

export const compactSession = (session: SessionId) =>
  Effect.gen(function* () {
    const { last: started } = yield* read({ session, order: "desc", limit: 1 });
    const rendered = yield* Actions.call(LoopApi.actions.render, { session });
    if ("_tag" in rendered) return rendered;
    if (!(yield* repliedSinceCompaction(session, rendered.through)))
      return { _tag: "Empty" } as const;
    const early = dropReason((yield* marksIn(session, started)).marks, rendered.through);
    if (early !== undefined) return dropped(early);
    const { summary, usage } = yield* summarize(rendered);
    return yield* write(session, started, { upTo: rendered.through, summary, usage });
  });
