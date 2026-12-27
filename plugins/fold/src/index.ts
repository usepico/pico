import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { ActionFailed, Actions, Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { InputId, LoopApi, type LoopEntry } from "@usepico/loop/api";
import { type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { newUlid } from "@usepico/ulid";
import { FoldApi } from "./api.ts";
import { endedRunsRule } from "./ended-runs.ts";
import { forgetDeleted } from "./forget.ts";
import { noticeText, shownOf } from "./notice.ts";
import { ledgerRule } from "./ledger-rule.ts";
import { pruned } from "./pruned.ts";
import { search } from "./search.ts";
import { type NewVersion, openStore } from "./store.ts";

const tool = (name: "write" | "invalidate" | "read" | "search") =>
  ({
    tool: `ledger_${name}`,
    action: FoldApi.actions[name].name,
    mode: "eager",
    context: ["session"],
  }) as const;

const ledgerGroup: ToolGroup = {
  group: "ledger",
  description: "Write, invalidate, search and read ledger entries, which outlast runs.",
  tools: [
    tool("write"),
    tool("invalidate"),
    { ...tool("search"), outputField: "text", resume: FoldApi.actions.search.name },
    { ...tool("read"), resume: FoldApi.actions.read.name },
  ],
};

export const fold = Plugin.define(FoldApi, {
  requires: [TranscriptApi, ToolsApi],
  setup: () =>
    Effect.gen(function* () {
      const store = yield* openStore(yield* Paths.data);
      yield* Hooks.on(KernelApi.hooks.started, () => forgetDeleted(store), { stage: "extend" });
      // A write after the deleted hook ran and before pico/transcript deleted the session would keep its
      // text until the next start.
      const deleting = new Set<SessionId>();
      const add = (session: SessionId, version: NewVersion) =>
        Effect.gen(function* () {
          if (deleting.has(session))
            return yield* ActionFailed.failed(`no session has the id ${session}`);
          const { last } = yield* Actions.call(TranscriptApi.actions.read, { session, limit: 1 });
          if (last === null) return yield* ActionFailed.failed(`no session has the id ${session}`);
          const at = yield* Clock.currentTimeMillis;
          return { version: yield* store.add(session, last, at, version) };
        });
      yield* Hooks.on(
        ToolsApi.hooks.register,
        (groups) => Effect.succeed([...groups, ledgerGroup]),
        { stage: "extend" },
      );
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.gen(function* () {
            const shown = shownOf(yield* store.of(request.session), request.entries);
            yield* store.show(request.session, request.last, shown);
            const text = noticeText(shown, yield* Effect.sync(DateTime.zoneMakeLocal));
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
        (deleted) =>
          Effect.as(
            Effect.andThen(
              Effect.sync(() => deleting.add(deleted.session)),
              store.drop(deleted.session),
            ),
            deleted,
          ),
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
        search: { run: search(store) },
        read: {
          run: ({ session, version }) =>
            Effect.gen(function* () {
              const found = yield* store.at(version);
              const live =
                found === undefined
                  ? null
                  : yield* Actions.call(TranscriptApi.actions.session, { session: found.session });
              if (found === undefined || live === null)
                return yield* ActionFailed.failed(`no ledger version ${version}`);
              if (found.invalidated === 1)
                return yield* ActionFailed.failed(
                  `ledger version ${version} invalidated ${found.key} and holds no text`,
                );
              const { key, summary, body } = found;
              return {
                key,
                summary,
                ...(body === null ? {} : { body }),
                ...(found.session === session ? {} : { session: found.session }),
              };
            }),
        },
      };
    }),
});

export default fold;
