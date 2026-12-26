import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import { Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { TranscriptApi } from "@usepico/transcript/api";
import { HistoryApi } from "./api.ts";
import { ingest } from "./ingest.ts";
import { read } from "./read.ts";
import { search } from "./search.ts";
import { openStore } from "./store.ts";

const historyGroup: ToolGroup = {
  group: "history",
  description: "Search and read what users and the assistant wrote in every session.",
  tools: [
    {
      tool: "history_search",
      action: HistoryApi.actions.search.name,
      resume: HistoryApi.actions.search.name,
      mode: "deferred",
      context: ["session"],
      outputField: "text",
    },
    {
      tool: "history_read",
      action: HistoryApi.actions.read.name,
      resume: HistoryApi.actions.read.name,
      mode: "deferred",
      outputField: "text",
    },
  ],
};

export const history = Plugin.define(HistoryApi, {
  requires: [TranscriptApi, ToolsApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const store = yield* openStore(yield* Paths.data);
      const caughtUp = yield* Ref.make(false);
      yield* Hooks.on(
        ToolsApi.hooks.expose,
        (exposed) => Effect.succeed({ ...exposed, groups: [...exposed.groups, historyGroup] }),
        { stage: "extend" },
      );
      yield* Hooks.on(
        KernelApi.hooks.started,
        () => Effect.asVoid(Effect.forkIn(ingest(store, caughtUp), scope)),
        { stage: "extend" },
      );
      return {
        search: { run: search(store, caughtUp) },
        read: { run: read(store, caughtUp) },
      };
    }),
});

export default history;
