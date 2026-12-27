import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import {
  ActionFailed,
  type ActionName,
  Hooks,
  Kernel,
  KernelApi,
  Paths,
  Plugin,
  PluginName,
} from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { UsageApi, UsageRecords } from "./api.ts";
import { dayLabeler, rowsOf } from "./rows.ts";
import { openStore, type Store } from "./store.ts";

interface Unread {
  readonly source: PluginName;
  readonly message: string;
}

const sourceOf = (action: ActionName) => PluginName.make(action.split("/").slice(0, 2).join("/"));

const decodeRecords = Schema.decodeUnknownResult(UsageRecords);

const pullFrom = (store: Store, action: ActionName) =>
  Effect.gen(function* () {
    const source = sourceOf(action);
    for (;;) {
      const outcome = yield* Kernel.call(action, {
        after: yield* Effect.orDie(store.position(source)),
      });
      if (outcome._tag === "Failure") return { source, message: outcome.message };
      const records = decodeRecords(outcome.output);
      if (records._tag === "Failure")
        return { source, message: `${action} answered something that is not usage records` };
      if (records.success.length === 0) return undefined;
      const added = yield* Effect.orDie(store.add(source, records.success));
      if (added === 0)
        return { source, message: `${action} answered only records it had answered before` };
    }
  });

export const usage = Plugin.define(UsageApi, {
  requires: [KernelApi, LoopApi],
  setup: () =>
    Effect.gen(function* () {
      const store = yield* openStore(yield* Paths.data);
      const reading = yield* Semaphore.make(1);
      const pull = reading
        .withPermit(
          Effect.gen(function* () {
            const actions = yield* Hooks.run(UsageApi.hooks.sources, [], { plugins: "all" });
            const unread: Array<Unread> = [];
            for (const action of new Set(actions)) {
              const failed = yield* pullFrom(store, action);
              if (failed !== undefined) unread.push(failed);
            }
            return unread;
          }),
        )
        .pipe(Effect.catchTag("HookFailed", (failed) => ActionFailed.failed(failed.message)));
      yield* Hooks.on(
        LoopApi.hooks.deleted,
        (deleted) =>
          Effect.flatMap(pull, (unread) =>
            unread.length === 0
              ? Effect.succeed(deleted)
              : ActionFailed.failed(
                  `usage was not read from ${unread.map(({ source, message }) => `${source}: ${message}`).join("; ")}`,
                ),
          ),
        { stage: "final", timeout: Duration.minutes(2) },
      );
      return {
        report: {
          run: ({ from, to, by = [], timeZone = "UTC" }) =>
            Effect.gen(function* () {
              if (from !== undefined && to !== undefined && from > to)
                return yield* ActionFailed.failed(`from ${from} is after to ${to}`);
              const dayOf = yield* Effect.try({
                try: () => dayLabeler(timeZone),
                catch: () => ActionFailed.failed(`${timeZone} is not a time zone name`),
              });
              const failed = yield* pull;
              const groups = new Set(by);
              const sums = yield* Effect.orDie(store.sums({ from, to, groups }));
              return { rows: rowsOf(sums, groups, dayOf), failed };
            }),
        },
      };
    }),
});

export default usage;
