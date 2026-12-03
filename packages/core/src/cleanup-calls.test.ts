import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import {
  Action,
  type ActionFailed,
  Actions,
  Decision,
  Delegate,
  Hooks,
  Plugin,
  Sessions,
  Transcript,
} from "@pico/plugin-api";
import { s1 } from "../test/conversation.ts";
import { session } from "../test/delegated.ts";
import { input } from "../test/fixtures.ts";
import { type CallView, plugin, settled, viewOf } from "../test/plugins.ts";
import { probe } from "../test/probe.ts";
import { call, linesOf, reply, runEnds, text, transcriptOnce } from "../test/scripted.ts";

const Jobs = Plugin.api("test/jobs", {
  actions: {
    cancel: Action.command({
      description: "Cancel a print job.",
      output: Schema.Struct({}),
    }),
    note: Action.command({
      description: "Note that a print job stopped.",
      output: Schema.Struct({}),
    }),
  },
});

const jobs = (ran: Ref.Ref<ReadonlyArray<string>>) => {
  const runs = (name: string) => ({
    run: () =>
      Effect.as(
        Ref.update(ran, (names) => [...names, name]),
        {},
      ),
  });
  return Plugin.define(Jobs, {
    setup: () => Effect.succeed({ cancel: runs("cancel"), note: runs("note") }),
  });
};

const Printer = Plugin.api("test/printer", {
  actions: {
    print: Action.command({
      description: "Print until stopped, then cancel the job.",
      expose: "eager",
      delegates: true,
      timeout: Duration.minutes(1),
      output: Schema.Struct({}),
    }),
  },
});

const finished = <A, R>(effect: Effect.Effect<A, ActionFailed, R>) =>
  Effect.map(Effect.exit(settled(effect)), (exit) =>
    Exit.isSuccess(exit) ? exit.value : "interrupted",
  );

const printer = (printing: Deferred.Deferred<void>, cleaned: Deferred.Deferred<unknown>) =>
  Plugin.define(Printer, {
    requires: [Jobs],
    setup: () =>
      Effect.succeed({
        print: {
          run: () =>
            Deferred.succeed(printing, undefined).pipe(
              Effect.andThen(Effect.never),
              Effect.onInterrupt(() =>
                Effect.all({
                  cancel: finished(Actions.call(Jobs.actions.cancel, {})),
                  note: finished(Actions.call(Jobs.actions.note, {})),
                  named: Effect.map(Delegate.call("jobs_note", {}), ({ text: body }) => body),
                }).pipe(Effect.flatMap((results) => Deferred.succeed(cleaned, results))),
              ),
            ),
        },
      }),
  });

describe("the cleanup of a call cut off by its timeout or an interrupt", () => {
  it.effect.each(["timeout", "interrupt"] as const)(
    "calls actions as the call's children under root Model, decided by action.call handlers and run to the end, while Delegate.call is cut off (%s)",
    (end) =>
      Effect.gen(function* () {
        const printing = yield* Deferred.make<void>();
        const cleaned = yield* Deferred.make<unknown>();
        const ran = yield* Ref.make<ReadonlyArray<string>>([]);
        const views = yield* Ref.make<ReadonlyArray<CallView & { action: string }>>([]);
        const guard = Plugin.define(Plugin.api("test/guard", {}), {
          setup: () =>
            Hooks.actionCall.on(
              { _tag: "Eq", target: "/root/_tag", is: "Model" },
              (seenCall, given) =>
                Effect.as(
                  Ref.update(views, (all) => [
                    ...all,
                    { action: seenCall.action, ...viewOf(seenCall) },
                  ]),
                  seenCall.action === "jobs_cancel"
                    ? Decision.block("models may not cancel print jobs")
                    : Decision.continue(given),
                ),
            ),
        });
        const { plugins } = yield* session(
          [reply(call("c1", "printer_print", {})), reply(text("Done."))],
          [jobs(ran), printer(printing, cleaned), guard],
        );
        const { results, lines } = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Print a test page."));
          yield* Deferred.await(printing);
          yield* end === "timeout" ? TestClock.adjust("1 minute") : Sessions.interrupt(s1);
          const results = yield* Deferred.await(cleaned);
          const entries =
            end === "timeout" ? yield* transcriptOnce(s1, runEnds(1)) : yield* Transcript.read(s1);
          return { results, lines: linesOf(entries) };
        }).pipe(Effect.provide(probe({ plugins })));
        const by = { _tag: "Model", reply: 3, seen: 2 };
        const cleanup = { by: plugin("test/printer"), root: by, parent: "c1" };
        expect({ results, ran: yield* Ref.get(ran), views: yield* Ref.get(views) }).toStrictEqual({
          results: {
            cancel: "Denied: models may not cancel print jobs",
            note: "succeeded",
            named: "interrupted: jobs_note ended with its parent call c1",
          },
          ran: ["note"],
          views: [
            { action: "printer_print", id: "c1", by, root: by },
            { action: "jobs_cancel", id: "c1/1", ...cleanup },
            { action: "jobs_note", id: "c1/2", ...cleanup },
          ],
        });
        const asked = ["input Print a test page.", "run-start", "Reply c1:printer_print"];
        expect(lines).toStrictEqual(
          end === "timeout"
            ? [
                ...asked,
                "result c1 timeout: printer_print ran longer than 1m; it may or may not have taken effect",
                "Reply Done.",
                "run-end Done",
              ]
            : [
                ...asked,
                "result c1 interrupted: the run ended before this call's result was written",
                "run-end Interrupted",
              ],
        );
      }),
  );
});

const Watcher = Plugin.api("test/watcher", {
  actions: {
    print: Action.command({
      description: "Print a test page within a second and leave a fiber watching the printer.",
      expose: "eager",
      timeout: Duration.seconds(1),
      output: Schema.Struct({}),
    }),
  },
});

describe("a call whose handler returns within its timeout", () => {
  it.effect(
    "keeps its result, written once a fiber the handler forked has cleaned up past the timeout",
    () =>
      Effect.gen(function* () {
        const cleaning = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const watcher = Plugin.define(Watcher, {
          setup: () =>
            Effect.succeed({
              print: {
                run: () =>
                  Effect.forkChild(
                    Effect.onInterrupt(Effect.never, () =>
                      Deferred.succeed(cleaning, undefined).pipe(
                        Effect.andThen(Deferred.await(release)),
                      ),
                    ),
                    { startImmediately: true },
                  ).pipe(Effect.as({})),
              },
            }),
        });
        const { plugins } = yield* session(
          [reply(call("c1", "watcher_print", {})), reply(text("Done."))],
          [watcher],
        );
        const lines = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Print a test page."));
          yield* Deferred.await(cleaning);
          yield* TestClock.adjust("1 second");
          yield* Effect.repeat(Effect.yieldNow, { times: 100 });
          const cleaningUp = linesOf(yield* Transcript.read(s1));
          yield* Deferred.succeed(release, undefined);
          return { cleaningUp, done: linesOf(yield* transcriptOnce(s1, runEnds(1))) };
        }).pipe(Effect.provide(probe({ plugins })));
        const asked = ["input Print a test page.", "run-start", "Reply c1:watcher_print"];
        expect(lines).toStrictEqual({
          cleaningUp: asked,
          done: [...asked, "result c1 {}", "Reply Done.", "run-end Done"],
        });
      }),
  );
});
