import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { aside } from "@usepico/aside";
import { AsideApi } from "@usepico/aside/api";
import { Actions, Hooks, KernelApi } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  archived,
  boot,
  byPurpose,
  chatted,
  create,
  entriesOf,
  failureOf,
  record,
  removed,
  report,
  replyUsing,
  S1,
  scriptedModels,
  source,
  tempDir,
  used,
  writeEntries,
} from "../test/stats.ts";
import { answer, fable } from "@usepico/models/testing";

describe("deleting a session", () => {
  it.effect(
    "succeeds for a session with a reply no report has read, and the next report holds that reply with its session id and cwd",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const after = yield* boot(
          { dir, models },
          Effect.gen(function* () {
            yield* create(S1, "/work/one");
            yield* chatted(models, used(70, 7));
            yield* archived();
            expect(yield* removed()).toStrictEqual({ _tag: "Deleted" });
            expect(yield* Actions.call(TranscriptApi.actions.session, { session: S1 })).toBeNull();
            return yield* report({ by: ["session", "cwd"] });
          }),
        );
        expect(after).toStrictEqual({
          rows: [{ session: S1, cwd: "/work/one", requests: 1, usage: used(70, 7) }],
          failed: [],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "counts a request that a handler stopping the session's work lets end last, whatever the plugins' order",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const stopping = Hooks.on(
          LoopApi.hooks.deleted,
          (deleted) =>
            Effect.as(
              writeEntries(deleted.session, [
                {
                  kind: "completion",
                  data: { purpose: "aside", model: fable, usage: used(5, 1) },
                },
              ]),
              deleted,
            ),
          { stage: "extend" },
        );
        const rows = yield* boot(
          { dir, models, handlers: stopping },
          Effect.gen(function* () {
            yield* create();
            yield* archived();
            yield* removed();
            return yield* byPurpose;
          }),
        );
        expect(rows.rows).toStrictEqual([{ purpose: "aside", requests: 1, usage: used(5, 1) }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "counts an aside whose reply arrived and whose transcript write is still out when the delete begins",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const writeOut = Deferred.makeUnsafe<void>();
        const release = Deferred.makeUnsafe<void>();
        const holding = Hooks.on(
          KernelApi.hooks["action-call"],
          (value) =>
            Effect.gen(function* () {
              if (
                value.call.by === "pico/completion" &&
                value.call.action === "pico/transcript/write"
              ) {
                yield* Deferred.succeed(writeOut, undefined);
                yield* Deferred.await(release);
                yield* Effect.repeat(Effect.yieldNow, { times: 500 });
              }
              if (value.call.action === "pico/completion/requests")
                yield* Deferred.succeed(release, undefined);
              return value;
            }),
          { stage: "extend" },
        );
        const rows = yield* boot(
          { dir, models, handlers: holding, sources: [["aside", aside]] },
          Effect.gen(function* () {
            yield* create();
            yield* chatted(models, used(70, 7));
            const asking = yield* Effect.forkChild(
              Actions.call(AsideApi.actions.ask, { session: S1, question: "why" }),
            );
            yield* answer(models, replyUsing(used(5, 1)));
            yield* Deferred.await(writeOut);
            yield* archived();
            expect(yield* removed()).toStrictEqual({ _tag: "Deleted" });
            yield* Fiber.interrupt(asking);
            return yield* report({ by: ["session", "cwd", "purpose"] });
          }),
        );
        expect(rows.rows).toStrictEqual([
          { session: S1, cwd: "/work/one", purpose: "aside", requests: 1, usage: used(5, 1) },
          { session: S1, cwd: "/work/one", purpose: "chat", requests: 1, usage: used(70, 7) },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails when a source cannot be read, keeping the session and its entries, and succeeds once the source answers",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const images = source("acme/images", [record("1", 1_000, 9)]);
        const seen = yield* boot(
          { dir, models, sources: [images.mount] },
          Effect.gen(function* () {
            yield* create();
            yield* chatted(models, used(70, 7));
            yield* archived();
            const before = yield* entriesOf();
            images.broken.message = "the images disk is gone";
            const failure = yield* failureOf(removed());
            const kept = yield* entriesOf();
            images.broken.message = undefined;
            const deleted = yield* removed();
            return { failure, before, kept, deleted, rows: yield* report({ by: ["source"] }) };
          }),
        );
        expect(seen.failure.message).toContain("pico/stats");
        expect(seen.kept.slice(0, seen.before.length)).toStrictEqual(seen.before);
        expect(seen.deleted).toStrictEqual({ _tag: "Deleted" });
        expect(seen.rows.rows.map(({ source: name, requests }) => [name, requests])).toStrictEqual([
          ["acme/images", 1],
          ["pico/loop", 1],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("works with pico/stats off, and the other plugins stay on", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const deleted = yield* boot(
        { dir, models, stats: false },
        Effect.gen(function* () {
          yield* create();
          yield* chatted(models, used(70, 7));
          yield* archived();
          return yield* removed();
        }),
      );
      expect(deleted).toStrictEqual({ _tag: "Deleted" });
    }).pipe(Effect.scoped),
  );
});
