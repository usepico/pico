import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import { Action, Delegate, Plugin } from "@pico/plugin-api";
import { firstRun } from "../test/conversation.ts";
import { delegated, session } from "../test/delegated.ts";
import { probe } from "../test/probe.ts";
import { call, reply, text } from "../test/scripted.ts";

describe("Delegate.call in a call the model made", () => {
  it.effect(
    "records the input it was given, though the caller and the action change those objects while it runs",
    () =>
      Effect.gen(function* () {
        const holding = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const Note = Plugin.api("test/note", {
          actions: {
            hold: Action.command({
              description: "Read a note, then scribble on it.",
              expose: "eager",
              input: Schema.Struct({ note: Schema.Json }),
              output: Schema.Struct({ read: Schema.Json }),
            }),
          },
        });
        const note = Plugin.define(Note, {
          setup: () =>
            Effect.succeed({
              hold: {
                run: ({ note: given }) =>
                  Deferred.succeed(holding, undefined).pipe(
                    Effect.andThen(Deferred.await(release)),
                    Effect.map(() => {
                      if (typeof given !== "object" || given === null || !("text" in given))
                        return { read: given };
                      const read = given.text ?? null;
                      Object.assign(given, { text: "scribbled on by the action" });
                      return { read };
                    }),
                  ),
              },
            }),
        });
        const Keeper = Plugin.api("test/keeper", {
          actions: {
            run: Action.command({
              description: "Hand a note to note_hold, then scribble on it while it runs.",
              expose: "eager",
              delegates: true,
              input: Schema.Struct({}),
              output: Schema.Struct({}),
            }),
          },
        });
        const keeper = Plugin.define(Keeper, {
          setup: () =>
            Effect.succeed({
              run: {
                run: () =>
                  Effect.gen(function* () {
                    const given = { note: { text: "first draft" } };
                    const asked = yield* Effect.forkChild(Delegate.call("note_hold", given), {
                      startImmediately: true,
                    });
                    yield* Deferred.await(holding);
                    given.note.text = "scribbled on by the caller";
                    yield* Deferred.succeed(release, undefined);
                    yield* Fiber.join(asked);
                    return {};
                  }),
              },
            }),
        });
        const { plugins } = yield* session(
          [reply(call("c1", "keeper_run", {})), reply(text("Done."))],
          [note, keeper],
        );
        const entries = yield* firstRun.pipe(Effect.provide(probe({ plugins })));
        expect(delegated(entries)).toStrictEqual([
          {
            _tag: "Nested",
            call: "c1/1",
            parent: "c1",
            action: "note_hold",
            input: { note: { text: "first draft" } },
            outcome: { _tag: "Success", output: { read: "first draft" } },
          },
        ]);
      }),
  );
});
