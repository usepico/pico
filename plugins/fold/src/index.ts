import * as Effect from "effect/Effect";
import { ActionFailed, Actions, Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { InputId, LoopApi, type LoopEntry } from "@usepico/loop/api";
import { type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { FoldApi } from "./api.ts";
import { endedRunsRule } from "./ended-runs.ts";
import { forgetDeleted } from "./forget.ts";
import { noticeText } from "./notice.ts";
import { ledgerRule } from "./ledger-rule.ts";
import { pruned } from "./pruned.ts";
import { type NewVersion, openStore } from "./store.ts";
import { newUlid } from "./ulid.ts";

const tool = (name: "write" | "invalidate" | "read") =>
  ({
    tool: `ledger_${name}`,
    action: FoldApi.actions[name].name,
    mode: "eager",
    context: ["session"],
  }) as const;

const ledgerGroup: ToolGroup = {
  group: "ledger",
  description: "Write, invalidate and read ledger entries, which outlast runs.",
  tools: [tool("write"), tool("invalidate"), tool("read")],
};

export const fold = Plugin.define(FoldApi, {
  requires: [TranscriptApi, ToolsApi],
  setup: () =>
    Effect.gen(function* () {
      const store = yield* openStore(yield* Paths.data);
      yield* Hooks.on(KernelApi.hooks.started, () => forgetDeleted(store), { stage: "extend" });
      const add = (session: SessionId, version: NewVersion) =>
        Effect.gen(function* () {
          const { last } = yield* Actions.call(TranscriptApi.actions.read, { session, limit: 1 });
          if (last === null) return yield* ActionFailed.failed(`no session has the id ${session}`);
          return { version: yield* store.add(session, last, version) };
        });
      yield* Hooks.on(
        ToolsApi.hooks.expose,
        (exposed) => Effect.succeed({ ...exposed, groups: [...exposed.groups, ledgerGroup] }),
        { stage: "extend" },
      );
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.gen(function* () {
            const text = noticeText(yield* store.of(request.session), request.entries);
            const notice: ReadonlyArray<LoopEntry> =
              text === undefined
                ? []
                : [
                    {
                      seq: Seq.make(request.last + 1),
                      kind: "input",
                      key: InputId.make(yield* newUlid),
                      data: { from: FoldApi.name, notice: true, text },
                    },
                  ];
            return {
              ...request,
              system: [...request.system, { priority: 600, text: ledgerRule }],
              entries: [...request.entries, ...notice],
            };
          }),
        { stage: "extend" },
      );
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.succeed({
            ...request,
            system: [...request.system, { priority: 500, text: endedRunsRule }],
          }),
        { stage: "extend" },
      );
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.succeed(
            request.system.some(({ text }) => text === endedRunsRule)
              ? { ...request, entries: pruned(request.entries) }
              : request,
          ),
        { stage: "filter" },
      );
      yield* Hooks.on(
        LoopApi.hooks.deleted,
        (deleted) => Effect.as(store.drop(deleted.session), deleted),
        { stage: "extend" },
      );
      return {
        write: {
          run: ({ session, key, summary, body }) =>
            add(session, {
              _tag: "Written",
              key,
              summary,
              ...(body === undefined ? {} : { body }),
            }),
        },
        invalidate: { run: ({ session, key }) => add(session, { _tag: "Invalidated", key }) },
        read: {
          run: ({ session, version }) =>
            Effect.gen(function* () {
              const found = yield* store.at(session, version);
              const {
                entries: [first],
              } = yield* Actions.call(TranscriptApi.actions.read, { session, limit: 1 });
              if (found === undefined || found.anchor < (first?.seq ?? Number.POSITIVE_INFINITY))
                return yield* ActionFailed.failed(`this session has no ledger version ${version}`);
              if (found.invalidated === 1)
                return yield* ActionFailed.failed(
                  `ledger version ${version} invalidated ${found.key} and holds no text`,
                );
              const { key, summary, body } = found;
              return { key, summary, ...(body === null ? {} : { body }) };
            }),
        },
      };
    }),
});

export default fold;
