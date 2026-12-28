import * as Effect from "effect/Effect";
import { ActionFailed, Actions, Hooks, type PluginName } from "@usepico/kernel-api";
import type { ModelRef } from "@usepico/models/api";
import { type Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { LoopApi } from "../api.ts";
import type { LoopEntry } from "../entry.ts";
import { pluginsOn } from "../plugins-on.ts";
import { nothingFolded, type OpenRun } from "./fold.ts";
import { messagesOf } from "./messages.ts";
import { catchUp } from "./session-reader.ts";

const keyOf = (entry: LoopEntry) => ("key" in entry ? entry.key : undefined);

const identityOf = (entry: LoopEntry) => JSON.stringify([entry.kind, keyOf(entry)]);

const identities = (entries: ReadonlyArray<LoopEntry>) =>
  new Map(entries.map((entry) => [entry.seq, identityOf(entry)]));

const addedBelow = (
  passed: ReadonlyMap<Seq, string>,
  returned: ReadonlyArray<LoopEntry>,
  last: Seq,
) => returned.find((entry) => entry.seq <= last && passed.get(entry.seq) !== identityOf(entry));

const byPriority = (parts: ReadonlyArray<{ readonly priority: number; readonly text: string }>) =>
  parts.toSorted((a, b) => a.priority - b.priority).map(({ text }) => text);

export const renderRequest = (
  session: SessionId,
  cwd: string,
  model: ModelRef,
  entries: ReadonlyArray<LoopEntry>,
  last: Seq,
  plugins: ReadonlyArray<PluginName>,
) =>
  Effect.gen(function* () {
    const passed = identities(entries);
    const request = yield* Hooks.run(
      LoopApi.hooks.request,
      { session, cwd, model, last, plugins, system: [], tail: [], tools: [], entries },
      { plugins },
    );
    const added = addedBelow(passed, request.entries, last);
    if (added !== undefined)
      return yield* ActionFailed.failed(
        `the request hook added an entry of kind ${added.kind} at seq ${added.seq}, at or below the session's newest seq ${last}; an added entry needs a seq above ${last}`,
      );
    return {
      model: request.model,
      system: byPriority(request.system),
      tail: byPriority(request.tail),
      tools: request.tools,
      messages: messagesOf(request.entries),
      cacheKey: session,
    };
  });

// Providers reject a reply whose calls have no results, so the render stops where that reply's
// request stopped reading.
const throughOf = (run: OpenRun | undefined, last: Seq) =>
  run !== undefined && run.unanswered.length > 0 && run.result !== undefined
    ? run.result.seen
    : last;

export const renderSession = (session: SessionId) =>
  Effect.gen(function* () {
    const { folded, read } = yield* catchUp(session, nothingFolded);
    const found = yield* Actions.call(TranscriptApi.actions.session, { session });
    const { model, last } = folded;
    if (found === null || model === undefined || last === null) {
      return { _tag: "NoSession" } as const;
    }
    const through = throughOf(folded.run, last);
    const plugins = yield* pluginsOn(session);
    const request = yield* renderRequest(
      session,
      found.cwd,
      model,
      read.filter(({ seq }) => seq <= through),
      last,
      plugins,
    );
    return { ...request, through };
  });
