import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { addUsage, callsOf, type Message, ModelsApi, textOf } from "@usepico/models/api";
import { type Entry, Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import type { DropReason } from "./api.ts";
import { Compaction, compactionKind } from "./entry.ts";
import { refused, summarizeText, userMessage } from "./prompt.ts";

type Rendered = Exclude<typeof LoopApi.actions.render.output.Type, { readonly _tag: "NoSession" }>;

// pico/rewind's entry: its later requests leave out every entry from input up to the entry.
const rewindKind = "rewind";
const isRewind = Schema.is(Schema.Struct({ input: Seq }));
const isCompaction = Schema.is(Compaction);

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
      callsOf(first.content).length === 0
        ? first
        : yield* reply(rendered, [...messages, ...refused(first)]);
    const summary = textOf(last.content);
    if (summary.trim() === "")
      return yield* ActionFailed.failed("the model wrote no summary, so nothing was written");
    return { summary, usage: last === first ? first.usage : addUsage(first.usage, last.usage) };
  });

const read = (input: typeof TranscriptApi.actions.read.input.Type) =>
  Actions.call(TranscriptApi.actions.read, input);

const marksIn = (session: SessionId, after: Seq | null) =>
  Effect.gen(function* () {
    const marks: Array<Entry> = [];
    while (true) {
      const from = marks.at(-1)?.seq ?? after;
      const page = yield* read({
        session,
        where: { _tag: "In", field: "kind", values: [rewindKind, compactionKind] },
        ...(from === null ? {} : { after: from }),
      });
      if (page.entries.length === 0) return { marks, last: page.last };
      marks.push(...page.entries);
    }
  });

const dropReason = (marks: ReadonlyArray<Entry>, through: Seq): DropReason | undefined =>
  marks.some(({ kind, data }) => kind === rewindKind && isRewind(data) && data.input <= through)
    ? "Rewound"
    : marks.some(({ kind }) => kind === compactionKind)
      ? "Superseded"
      : undefined;

const dropped = (reason: DropReason) => ({ _tag: "Dropped", reason }) as const;

// A session created again after a delete keeps its id; seqs are global, so its first seq differs.
const originOf = (session: SessionId) =>
  Effect.map(read({ session, limit: 1 }), ({ entries }) => entries[0]?.seq);

interface Start {
  readonly origin: Seq | undefined;
  // The session's last seq before the render.
  readonly last: Seq | null;
}

// Writes compaction unless the session was deleted, or a rewind or compaction entry came after the
// start.
const write = (session: SessionId, start: Start, compaction: Compaction) =>
  Effect.gen(function* () {
    while (true) {
      const { marks, last } = yield* marksIn(session, start.last);
      const reason = dropReason(marks, compaction.upTo);
      if (reason !== undefined) return dropped(reason);
      if ((yield* originOf(session)) !== start.origin) return dropped("Deleted");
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

// Whether the session's newest compaction already summarizes everything up to through, as when
// through is a reply's seen that came before that compaction was written.
const covered = (session: SessionId, through: Seq) =>
  Effect.map(
    read({
      session,
      where: { _tag: "In", field: "kind", values: [compactionKind] },
      order: "desc",
      limit: 1,
    }),
    ({ entries: [newest] }) =>
      newest !== undefined && isCompaction(newest.data) && newest.data.upTo >= through,
  );

export const compactSession = (session: SessionId) =>
  Effect.gen(function* () {
    const origin = yield* originOf(session);
    const { last: started } = yield* read({ session, order: "desc", limit: 1 });
    const rendered = yield* Actions.call(LoopApi.actions.render, { session });
    if ("_tag" in rendered) return rendered;
    if (!rendered.messages.some(({ role }) => role === "assistant"))
      return { _tag: "Empty" } as const;
    const early = dropReason((yield* marksIn(session, started)).marks, rendered.through);
    if (early !== undefined) return dropped(early);
    if (yield* covered(session, rendered.through)) return { _tag: "Empty" } as const;
    const { summary, usage } = yield* summarize(rendered);
    return yield* write(
      session,
      { origin, last: started },
      { upTo: rendered.through, summary, usage },
    );
  });
