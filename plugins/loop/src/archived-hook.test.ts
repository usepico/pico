import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import {
  asUi,
  fable,
  holdingTranscript,
  I1,
  readAll,
  S1,
  S2,
  scriptedModels,
  settle,
  tempDir,
  until,
} from "../test/loop.ts";

const { archive, create, send } = LoopApi.actions;

const chain = Array.from({ length: 20 }, (_, at) =>
  SessionId.make(`01KDVDNA006WS0A7AS7VS1T5${String(at).padStart(2, "0")}`),
);

// test/ui archives the session after each one in chain that the loop archives, as a plugin that
// archives a session's children does, after letting other fibers run first when slow.
const archivesNext =
  (slow = false) =>
  () =>
    Hooks.on(
      LoopApi.hooks.archived,
      (value) => {
        const next = chain[chain.indexOf(value.session) + 1];
        return !value.archived || next === undefined
          ? Effect.succeed(value)
          : Effect.as(
              Effect.andThen(
                slow ? settle : Effect.void,
                Actions.call(archive, { session: next, archived: true }),
              ),
              value,
            );
      },
      { stage: "extend" },
    );

describe("archived handlers that archive another session", () => {
  it.effect("reach every session of a chain longer than the kernel's limit of nested calls", () =>
    Effect.gen(function* () {
      const seen = yield* asUi(
        yield* scriptedModels,
        Effect.gen(function* () {
          yield* Effect.forEach(chain, (id) =>
            Actions.call(create, { id, cwd: "/tmp/w", model: fable }),
          );
          yield* Actions.call(archive, { session: chain[0] ?? S1, archived: true });
          return yield* Effect.forEach(chain, (session) =>
            Effect.map(readAll(session), (entries) => entries.at(-1)?.kind),
          );
        }),
        { more: archivesNext() },
      );
      expect(seen).toStrictEqual(chain.map(() => "archive"));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "run again when pico starts before another session's open run resumes, so a run the hook archives does not ask its model again",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const [first = S1, second = S2] = chain;
        yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: first, cwd: "/tmp/w", model: fable });
            yield* Actions.call(create, { id: second, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: second, id: I1, text: "打印机打印不了" });
            yield* Actions.call(TranscriptApi.actions.write, {
              session: first,
              entries: [{ kind: "archive", data: { archived: true } }],
            });
          }),
          { dir },
        );
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            const entries = yield* until(second, (all) => all.at(-1)?.kind === "archive");
            yield* settle;
            return entries.slice(-2).map(({ kind }) => kind);
          }),
          { dir, more: archivesNext(true) },
        );
        expect(seen).toStrictEqual(["run-end", "archive"]);
        expect(models.seen.filter(({ cacheKey }) => cacheKey === second)).toHaveLength(0);
      }).pipe(Effect.scoped),
  );
});

describe("an archive whose caller stops waiting while the archived hook runs", () => {
  it.effect("keeps a send to the session waiting until the hook returns", () =>
    Effect.gen(function* () {
      const reached = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const seen = yield* asUi(
        yield* scriptedModels,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          const archiving = yield* Effect.forkScoped(
            Actions.call(archive, { session: S1, archived: true }),
          );
          yield* Deferred.await(reached);
          yield* Effect.forkScoped(Fiber.interrupt(archiving));
          const sending = yield* Effect.forkScoped(
            Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" }),
          );
          yield* settle;
          const during = (yield* readAll(S1)).map(({ kind }) => kind);
          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(sending);
          return { during, after: (yield* readAll(S1)).map(({ kind }) => kind) };
        }),
        {
          more: () =>
            Hooks.on(
              LoopApi.hooks.archived,
              (value) =>
                value.archived
                  ? Effect.as(
                      Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(release)),
                      value,
                    )
                  : Effect.succeed(value),
              { stage: "extend" },
            ),
        },
      );
      expect(seen).toStrictEqual({
        during: ["model", "archive"],
        after: ["model", "archive", "archive", "input", "run-start"],
      });
    }).pipe(Effect.scoped),
  );
});

describe("a send while an archive's entry is written", () => {
  it.effect(
    "waits until the archive's hook returns, so the hooks run in the order of the entries",
    () =>
      Effect.gen(function* () {
        const reached = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const calls: Array<boolean> = [];
        yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            const archiving = yield* Effect.forkScoped(
              Actions.call(archive, { session: S1, archived: true }),
            );
            yield* Deferred.await(reached);
            const sending = yield* Effect.forkScoped(
              Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" }),
            );
            yield* settle;
            yield* Deferred.succeed(release, undefined);
            yield* Fiber.join(archiving);
            yield* Fiber.join(sending);
          }),
          {
            more: () =>
              Hooks.on(
                LoopApi.hooks.archived,
                (value) =>
                  Effect.sync(() => {
                    calls.push(value.archived);
                    return value;
                  }),
                { stage: "extend" },
              ),
            transcript: holdingTranscript(
              (data) => data.archived && data.deleting !== true,
              reached,
              release,
            ),
          },
        );
        expect(calls).toStrictEqual([true, false]);
      }).pipe(Effect.scoped),
  );
});
