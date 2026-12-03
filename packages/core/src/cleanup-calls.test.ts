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
      input: Schema.Struct({}),
      output: Schema.Struct({}),
    }),
    note: Action.command({
      description: "Note that a print job stopped.",
      input: Schema.Struct({}),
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
      input: Schema.Struct({}),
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

const Tidy = Plugin.api("test/tidy", {
  actions: {
    wait: Action.command({
      description: "Wait until stopped, then tidy up for two seconds.",
      expose: "eager",
      input: Schema.Struct({}),
      output: Schema.Struct({}),
    }),
  },
});

const tidy = (waiting: Deferred.Deferred<void>, tidying: Deferred.Deferred<void>) =>
  Plugin.define(Tidy, {
    setup: () =>
      Effect.succeed({
        wait: {
          run: () =>
            Deferred.succeed(waiting, undefined).pipe(
              Effect.andThen(Effect.never),
              Effect.onInterrupt(() =>
                Deferred.succeed(tidying, undefined).pipe(
                  Effect.andThen(Effect.sleep("2 seconds")),
                ),
              ),
              Effect.as({}),
            ),
        },
      }),
  });

const Watch = Plugin.api("test/watch", {
  actions: {
    run: Action.command({
      description: "Call tidy_wait by name with a one-second timeout.",
      expose: "eager",
      delegates: true,
      timeout: Duration.seconds(2),
      input: Schema.Struct({ detached: Schema.Boolean }),
      output: Schema.Struct({}),
    }),
  },
});

const watch = (answered: Deferred.Deferred<string>) =>
  Plugin.define(Watch, {
    setup: () =>
      Effect.succeed({
        run: {
          run: ({ detached }) => {
            const named = Delegate.call("tidy_wait", {}, { timeout: Duration.seconds(1) }).pipe(
              Effect.flatMap(({ text: body }) => Deferred.succeed(answered, body)),
            );
            return (
              detached
                ? Effect.andThen(Effect.forkDetach(named, { startImmediately: true }), Effect.never)
                : named
            ).pipe(Effect.as({}));
          },
        },
      }),
  });

describe("a delegated call still cleaning up after its own timeout when its parent's timeout ends", () => {
  it.effect.each(["awaited", "detached"] as const)(
    "is cut off by its parent, interrupted and without a row (%s)",
    (form) =>
      Effect.gen(function* () {
        const waiting = yield* Deferred.make<void>();
        const tidying = yield* Deferred.make<void>();
        const answered = yield* Deferred.make<string>();
        const { plugins } = yield* session(
          [reply(call("c1", "watch_run", { detached: form === "detached" })), reply(text("Done."))],
          [tidy(waiting, tidying), watch(answered)],
        );
        const lines = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Print a test page."));
          yield* Deferred.await(waiting);
          yield* TestClock.adjust("1 second");
          yield* Deferred.await(tidying);
          yield* TestClock.adjust("1 second");
          yield* TestClock.adjust("1 second");
          return linesOf(yield* transcriptOnce(s1, runEnds(1)));
        }).pipe(Effect.provide(probe({ plugins })));
        const answer = (yield* Deferred.isDone(answered))
          ? yield* Deferred.await(answered)
          : "no answer";
        expect({ answer, lines }).toStrictEqual({
          answer:
            form === "detached"
              ? "interrupted: tidy_wait ended with its parent call c1"
              : "no answer",
          lines: [
            "input Print a test page.",
            "run-start",
            "Reply c1:watch_run",
            "result c1 timeout: watch_run ran longer than 2s; it may or may not have taken effect",
            "Reply Done.",
            "run-end Done",
          ],
        });
      }),
  );
});
