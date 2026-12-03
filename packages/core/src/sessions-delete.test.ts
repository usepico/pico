import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";
import * as Ref from "effect/Ref";
import * as Scheduler from "effect/Scheduler";
import * as Schema from "effect/Schema";
import { Action, Plugin, Sessions, Transcript } from "@pico/plugin-api";
import { s1 } from "../test/conversation.ts";
import { control } from "../test/control.ts";
import { input, sessionId } from "../test/fixtures.ts";
import { printer } from "../test/printer.ts";
import { probe } from "../test/probe.ts";
import {
  call,
  linesOf,
  models,
  reply,
  runEnds,
  scripted,
  text,
  transcriptOnce,
} from "../test/scripted.ts";

const hello = ["input Hello again.", "run-start", "Reply Hi.", "run-end Done"];

describe("Sessions.delete", () => {
  it.effect(
    "of a session mid-run returns once its run's fiber exits, and a session made again with its id holds only its own rows",
    () =>
      Effect.gen(function* () {
        const printing = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const provider = yield* scripted();
        yield* provider.answer(reply(call("c1", "printer_print", {})), reply(text("Hi.")));
        const slow = printer({
          print: Deferred.succeed(printing, undefined).pipe(
            Effect.andThen(Effect.uninterruptible(Deferred.await(release))),
            Effect.as({ pages: 1 }),
          ),
        });
        const { waited, entries } = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Print a test page."));
          yield* Deferred.await(printing);
          const deleting = yield* Effect.forkChild(Sessions.delete(s1));
          yield* Sessions.exists(s1).pipe(
            Effect.tap(() => Effect.yieldNow),
            Effect.repeat({ until: (exists) => !exists }),
          );
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("M1", "Hello again."));
          yield* transcriptOnce(s1, runEnds(1));
          const waited = deleting.pollUnsafe() === undefined;
          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(deleting);
          return { waited, entries: yield* Transcript.read(s1) };
        }).pipe(Effect.provide(probe({ plugins: [provider.plugin, models(), slow] })));
        expect(linesOf(entries)).toStrictEqual(hello);
        expect(waited).toBe(true);
      }),
  );

  it.effect(
    "of a session with many children, raced by a send to a child made again with its id, leaves that new run going, and its model call sees only the new session",
    () =>
      Effect.gen(function* () {
        const parent = sessionId("P1");
        const children = Array.from({ length: 200 }, (_, at) => sessionId(`C${at + 1000}`));
        const remade = sessionId("C1199");
        const deleted = yield* Deferred.make<void>();
        const provider = yield* scripted();
        yield* provider.answer(
          reply(text("Old answer.")),
          Effect.as(Deferred.await(deleted), reply(text("New answer."))),
        );
        const entries = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: parent, cwd: "/work/old" });
          for (const child of children)
            yield* Sessions.create({ id: child, parent, cwd: "/work/old" });
          yield* Sessions.send(remade, input("N1", "Old private input."));
          yield* transcriptOnce(remade, runEnds(1));
          const deleting = yield* Effect.forkChild(
            Sessions.delete(parent).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 1)),
          );
          yield* Sessions.exists(remade).pipe(
            Effect.tap(() => Effect.yieldNow),
            Effect.repeat({ until: (exists) => !exists }),
          );
          yield* Sessions.create({ id: remade, cwd: "/work/new" });
          yield* Sessions.send(remade, input("M1", "New input."));
          yield* Fiber.join(deleting);
          yield* Deferred.succeed(deleted, undefined);
          return yield* transcriptOnce(remade, runEnds(1));
        }).pipe(Effect.provide(probe({ plugins: [provider.plugin, models()] })));
        expect(linesOf(entries)).toStrictEqual([
          "input New input.",
          "run-start",
          "Reply New answer.",
          "run-end Done",
        ]);
        const [, sent] = provider.received;
        expect({
          cwd: sent?.session.cwd,
          messages: sent?.messages.map((message) =>
            message.parts.map((part) => (part.type === "text" ? part.text : part.type)).join(" "),
          ),
        }).toStrictEqual({ cwd: "/work/new", messages: ["New input."] });
      }),
  );

  it.effect(
    "by an action in the run it deletes, which makes the session again, refuses that run's later writes",
    () =>
      Effect.gen(function* () {
        const returned = yield* Deferred.make<void>();
        const Rebuild = Plugin.api("test/rebuild", {
          actions: {
            again: Action.command({
              description: "Delete this session and start it again.",
              expose: "eager",
              session: true,
              input: Schema.Struct({}),
              output: Schema.Struct({}),
            }),
          },
        });
        const rebuild = Plugin.define(Rebuild, {
          setup: () =>
            Effect.succeed({
              again: {
                run: (_input, { session }) =>
                  Effect.gen(function* () {
                    yield* Sessions.delete(session);
                    yield* Effect.orDie(Sessions.create({ id: session, cwd: "/work/S1" }));
                    yield* Effect.orDie(Sessions.send(session, input("M1", "Hello again.")));
                    yield* Deferred.succeed(returned, undefined);
                    return {};
                  }),
              },
            }),
        });
        const provider = yield* scripted();
        yield* provider.answer(reply(call("c1", "rebuild_again", {})), reply(text("Hi.")));
        const entries = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Start over."));
          yield* Deferred.await(returned);
          yield* transcriptOnce(s1, runEnds(1));
          yield* Effect.repeat(Effect.yieldNow, { times: 50 });
          return yield* Transcript.read(s1);
        }).pipe(Effect.provide(probe({ plugins: [provider.plugin, models(), rebuild] })));
        expect(linesOf(entries)).toStrictEqual(hello);
      }),
  );

  it.effect("by an action in a run of the session or of its child returns", () =>
    Effect.gen(function* () {
      const parent = sessionId("P1");
      const child = sessionId("C1");
      const returned = yield* Ref.make(0);
      const provider = yield* scripted();
      yield* provider.answer(
        reply(call("c1", "control_delete", { session: s1 })),
        reply(call("c1", "control_delete", { session: parent })),
      );
      const remover = control(() => Ref.update(returned, (count) => count + 1));
      const exists = yield* Effect.gen(function* () {
        yield* Sessions.create({ id: s1, cwd: "/work/S1" });
        yield* Sessions.send(s1, input("N1", "Delete this session."));
        yield* Ref.get(returned).pipe(
          Effect.tap(() => Effect.yieldNow),
          Effect.repeat({ until: (count) => count === 1 }),
        );
        yield* Sessions.create({ id: parent, cwd: "/work/P1" });
        yield* Sessions.create({ id: child, parent, cwd: "/work/C1" });
        yield* Sessions.send(child, input("M1", "Delete your parent."));
        yield* Ref.get(returned).pipe(
          Effect.tap(() => Effect.yieldNow),
          Effect.repeat({ until: (count) => count === 2 }),
        );
        return [
          yield* Sessions.exists(s1),
          yield* Sessions.exists(parent),
          yield* Sessions.exists(child),
        ];
      }).pipe(Effect.provide(probe({ plugins: [provider.plugin, models(), remover] })));
      expect(exists).toStrictEqual([false, false, false]);
    }),
  );

  it.effect(
    "by work an earlier run of the session left in its plugin's scope stops the open run and waits for it",
    () =>
      Effect.gen(function* () {
        const go = yield* Deferred.make<void>();
        const deleted = yield* Deferred.make<boolean>();
        const printing = yield* Deferred.make<void>();
        const stopped = yield* Ref.make(false);
        const Jobs = Plugin.api("test/jobs", {
          actions: {
            later: Action.command({
              description: "Delete this session once told to.",
              expose: "eager",
              session: true,
              input: Schema.Struct({}),
              output: Schema.Struct({}),
            }),
          },
        });
        const jobs = Plugin.define(Jobs, {
          setup: () =>
            Effect.gen(function* () {
              const scope = yield* FiberSet.make<void>();
              return {
                later: {
                  run: (_input, { session }) =>
                    FiberSet.run(
                      scope,
                      Deferred.await(go).pipe(
                        Effect.andThen(Sessions.delete(session)),
                        Effect.andThen(
                          Effect.flatMap(Ref.get(stopped), (was) => Deferred.succeed(deleted, was)),
                        ),
                      ),
                    ).pipe(Effect.as({})),
                },
              };
            }),
        });
        const slow = printer({
          print: Deferred.succeed(printing, undefined).pipe(
            Effect.andThen(Effect.never),
            Effect.onInterrupt(() => Ref.set(stopped, true)),
          ),
        });
        const provider = yield* scripted();
        yield* provider.answer(
          reply(call("c1", "jobs_later", {})),
          reply(text("It will go.")),
          reply(call("c2", "printer_print", {})),
        );
        const outcome = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Delete this session later."));
          yield* transcriptOnce(s1, runEnds(1));
          yield* Sessions.send(s1, input("N2", "Print a test page."));
          yield* Deferred.await(printing);
          yield* Deferred.succeed(go, undefined);
          return {
            stoppedFirst: yield* Deferred.await(deleted),
            exists: yield* Sessions.exists(s1),
          };
        }).pipe(Effect.provide(probe({ plugins: [provider.plugin, models(), jobs, slow] })));
        expect(outcome).toStrictEqual({ stoppedFirst: true, exists: false });
      }),
  );
});
