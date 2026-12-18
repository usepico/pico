import * as Effect from "effect/Effect";
import { Actions, Hooks } from "@usepico/kernel-api";
import type { ModelRef } from "@usepico/models/api";
import { type Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { LoopApi } from "./api.ts";
import type { LoopEntry } from "./entry.ts";
import { nothingFolded, type OpenRun } from "./fold.ts";
import { messagesOf } from "./messages.ts";
import { catchUp } from "./session-reader.ts";

export const renderRequest = (
  session: SessionId,
  cwd: string,
  model: ModelRef,
  entries: ReadonlyArray<LoopEntry>,
) =>
  Effect.map(
    Hooks.run(LoopApi.hooks.request, { session, cwd, model, system: [], tools: [], entries }),
    (request) => ({
      model: request.model,
      system: request.system.toSorted((a, b) => a.priority - b.priority).map(({ text }) => text),
      tools: request.tools,
      messages: messagesOf(request.entries),
      cacheKey: session,
    }),
  );

// Providers reject a reply whose calls have no results, so the render stops where that reply's
// request stopped reading.
const throughOf = (run: OpenRun | undefined, last: Seq) =>
  run !== undefined && run.unanswered.length > 0 && run.result !== undefined
    ? run.result.seen
    : last;

export const sessionRequest = (session: SessionId) =>
  Effect.gen(function* () {
    const found = yield* Actions.call(TranscriptApi.actions.session, { session });
    if (found === null) return { _tag: "NoSession" } as const;
    const { folded, read } = yield* catchUp(session, nothingFolded);
    const { model, last } = folded;
    if (model === undefined || last === null) return { _tag: "NoSession" } as const;
    const through = throughOf(folded.run, last);
    const request = yield* renderRequest(
      session,
      found.cwd,
      model,
      read.filter(({ seq }) => seq <= through),
    );
    return { ...request, through };
  });
