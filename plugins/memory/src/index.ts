import * as Effect from "effect/Effect";
import { ActionFailed, Actions, Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { InputId, LoopApi, type LoopEntry } from "@usepico/loop/api";
import { type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { MemoryApi } from "./api.ts";
import { forgetDeleted } from "./forget.ts";
import { noticeText } from "./notice.ts";
import { rule } from "./rule.ts";
import { type NewVersion, openStore } from "./store.ts";
import { newUlid } from "./ulid.ts";

const tool = (name: "write" | "forget" | "read") =>
  ({
    tool: `memory_${name}`,
    action: MemoryApi.actions[name].name,
    mode: "eager",
    context: ["session"],
  }) as const;

const memoryGroup: ToolGroup = {
  group: "memory",
  description: "Write, forget and read memory entries, which outlast runs.",
  tools: [tool("write"), tool("forget"), tool("read")],
};

export const memory = Plugin.define(MemoryApi, {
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
        (exposed) => Effect.succeed({ ...exposed, groups: [...exposed.groups, memoryGroup] }),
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
                      seq: Seq.make((request.entries.at(-1)?.seq ?? -1) + 1),
                      kind: "input",
                      key: InputId.make(yield* newUlid),
                      data: { from: MemoryApi.name, notice: true, text },
                    },
                  ];
            return {
              ...request,
              system: [...request.system, { priority: 600, text: rule }],
              entries: [...request.entries, ...notice],
            };
          }),
        { stage: "extend" },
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
        forget: { run: ({ session, key }) => add(session, { _tag: "Forgot", key }) },
        read: {
          run: ({ session, version }) =>
            Effect.gen(function* () {
              const found = yield* store.at(session, version);
              const {
                entries: [first],
              } = yield* Actions.call(TranscriptApi.actions.read, { session, limit: 1 });
              if (found === undefined || found.anchor < (first?.seq ?? Number.POSITIVE_INFINITY))
                return yield* ActionFailed.failed(`this session has no memory version ${version}`);
              if (found._tag === "Forgot")
                return yield* ActionFailed.failed(
                  `memory version ${version} forgot ${found.key} and holds no text`,
                );
              const { key, summary, body } = found;
              return { key, summary, ...(body === undefined ? {} : { body }) };
            }),
        },
      };
    }),
});

export default memory;
