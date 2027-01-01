import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { runRefusingTools } from "@usepico/completion/api";
import { textOf } from "@usepico/models/api";
import { hiddenFrom, rangesOf } from "@usepico/rewind/api";
import { type Entry, Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import type { DropReason } from "./api.ts";
import { Compaction, compactionKind } from "./entry.ts";
import { hiddenOn, newestCompaction, rewindsOf } from "./line.ts";
import { refusalText, summarizeText, userMessage } from "./prompt.ts";

type Rendered = Exclude<typeof LoopApi.actions.render.output.Type, { readonly _tag: "NoSession" }>;

const isRewind = Schema.is(Schema.Struct({ after: Seq }));
const isCompaction = Schema.is(Compaction);

const summarize = (session: SessionId, rendered: Rendered) =>
  Effect.gen(function* () {
    const answer = yield* runRefusingTools(
      {
        session,
        purpose: "compaction",
        model: rendered.model,
        system: rendered.system,
        tools: rendered.tools,
        messages: [...rendered.messages, userMessage(summarizeText)],
        cacheKey: rendered.cacheKey,
      },
      refusalText,
    );
    if (answer._tag === "NoSession") return answer;
    const summary = textOf(answer.content);
    if (summary.trim() === "")
      return yield* ActionFailed.failed("the model wrote no summary, so nothing was written");
    return summary;
  });

const read = (input: typeof TranscriptApi.actions.read.input.Type) =>
  Actions.call(TranscriptApi.actions.read, input);

// Whether the conversation still holds what the line held when the summary began: by the tree the log
// makes, that is so when the newest entry of that line at or before through is still on the line. A
// rewind stands for the entry it goes on after.
const dropReason = (
  rewinds: ReadonlyArray<Entry>,
  compactions: ReadonlyArray<Entry>,
  through: Seq,
): DropReason | undefined => {
  const now = rangesOf(rewinds);
  const kept = (seq: number) => hiddenFrom(now, seq) === undefined;
  let at: number = through;
  for (;;) {
    const rewind = rewinds.find(({ seq }) => seq === at);
    if (rewind === undefined || !isRewind(rewind.data)) break;
    at = rewind.data.after;
  }
  if (!kept(at)) return "Rewound";
  return compactions.some(({ seq }) => kept(seq)) ? "Superseded" : undefined;
};

const sinceStart = (session: SessionId, after: Seq | null) =>
  Effect.gen(function* () {
    const { last } = yield* read({ session, order: "desc", limit: 1 });
    const rewinds = yield* rewindsOf(session);
    const compactions: Array<Entry> = [];
    while (true) {
      const from = compactions.at(-1)?.seq ?? after;
      const page = yield* read({
        session,
        where: { _tag: "In", field: "kind", values: [compactionKind] },
        ...(from === null ? {} : { after: from }),
      });
      if (page.entries.length === 0) return { rewinds, compactions, last };
      compactions.push(...page.entries);
    }
  });

const dropped = (reason: DropReason) => ({ _tag: "Dropped", reason }) as const;

interface Start {
  // The session's last seq before the render.
  readonly last: Seq | null;
}

// Writes compaction unless the session was deleted, or a rewind or compaction entry came after the
// start.
const write = (session: SessionId, start: Start, compaction: Compaction) =>
  Effect.gen(function* () {
    while (true) {
      const { rewinds, compactions, last } = yield* sinceStart(session, start.last);
      const reason = dropReason(rewinds, compactions, compaction.upTo);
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

// Whether the conversation's newest compaction already summarizes everything up to through, as when
// through is a reply's seen that came before that compaction was written.
const covered = (session: SessionId, through: Seq) =>
  Effect.gen(function* () {
    const newest = yield* newestCompaction(session, yield* hiddenOn(session));
    return newest !== undefined && isCompaction(newest.data) && newest.data.upTo >= through;
  });

export const compactSession = (session: SessionId) =>
  Effect.gen(function* () {
    const { last: started } = yield* read({ session, order: "desc", limit: 1 });
    const rendered = yield* Actions.call(LoopApi.actions.render, { session });
    if ("_tag" in rendered) return rendered;
    if (!rendered.messages.some(({ role }) => role === "assistant"))
      return { _tag: "Empty" } as const;
    const since = yield* sinceStart(session, started);
    const early = dropReason(since.rewinds, since.compactions, rendered.through);
    if (early !== undefined) return dropped(early);
    if (yield* covered(session, rendered.through)) return { _tag: "Empty" } as const;
    const summary = yield* summarize(session, rendered);
    if (typeof summary !== "string") return dropped("Deleted");
    return yield* write(session, { last: started }, { upTo: rendered.through, summary });
  });
