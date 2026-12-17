import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { Hooks, Paths, Plugin } from "@usepico/kernel-api";
import { InputId, LoopApi, type LoopEntry } from "@usepico/loop/api";
import { Seq, type SessionId } from "@usepico/transcript/api";
import { indexNotice } from "./index-notice.ts";
import { pruned } from "./pruned.ts";
import { ruleFor } from "./rule.ts";
import { newUlid } from "./ulid.ts";

const PruneApi = Plugin.api("pico/prune", {});

export const prune = Plugin.define(PruneApi, {
  setup: () =>
    Effect.gen(function* () {
      const data = yield* Paths.data;
      const indexOf = (session: SessionId) => `${data}/${session}/INDEX.md`;
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.gen(function* () {
            const dir = `${data}/${request.session}`;
            const index = indexOf(request.session);
            const text = yield* indexNotice(dir, index);
            const notice: ReadonlyArray<LoopEntry> =
              text === undefined
                ? []
                : [
                    {
                      seq: Seq.make((request.entries.at(-1)?.seq ?? -1) + 1),
                      kind: "input",
                      key: InputId.make(yield* newUlid),
                      data: { from: PruneApi.name, notice: true, text },
                    },
                  ];
            return {
              ...request,
              system: [...request.system, { priority: 500, text: ruleFor(index) }],
              entries: [...request.entries, ...notice],
            };
          }),
        { stage: "extend" },
      );
      yield* Hooks.on(
        LoopApi.hooks.deleted,
        (deleted) =>
          Effect.flatMap(FileSystem.FileSystem, (fs) =>
            fs.remove(`${data}/${deleted.session}`, { recursive: true, force: true }),
          ).pipe(Effect.provide(BunFileSystem.layer), Effect.as(deleted)),
        { stage: "extend" },
      );
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) => {
          const rule = ruleFor(indexOf(request.session));
          return Effect.succeed(
            request.system.some(({ text }) => text === rule)
              ? { ...request, entries: pruned(request.entries) }
              : request,
          );
        },
        { stage: "filter" },
      );
    }),
});

export default prune;
