import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { type Message, ModelsApi } from "@usepico/models/api";
import { type Entry, Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import type { DropReason } from "./api.ts";
import { type Compaction, compactionKind } from "./entry.ts";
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

const marksAfter = (session: SessionId, through: Seq) =>
  Effect.gen(function* () {
    const marks: Array<Entry> = [];
    while (true) {
      const page = yield* Actions.call(TranscriptApi.actions.read, {
        session,
        after: marks.at(-1)?.seq ?? through,
        where: { _tag: "In", field: "kind", values: [rewindKind, compactionKind] },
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

const write = (session: SessionId, compaction: Compaction) =>
  Effect.gen(function* () {
    while (true) {
      const { marks, last } = yield* marksAfter(session, compaction.upTo);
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
    const rendered = yield* Actions.call(LoopApi.actions.render, { session });
    if ("_tag" in rendered) return rendered;
    if (!rendered.messages.some(({ role }) => role === "assistant"))
      return { _tag: "Empty" } as const;
    const early = dropReason(
      (yield* marksAfter(session, rendered.through)).marks,
      rendered.through,
    );
    if (early !== undefined) return dropped(early);
    const { summary, usage } = yield* summarize(rendered);
    return yield* write(session, { upTo: rendered.through, summary, usage });
  });
