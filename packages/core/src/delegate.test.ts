import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import {
  Action,
  ActionFailed,
  Actions,
  type ActionCallHandler,
  Decision,
  Delegate,
  type Entry,
  Hooks,
  Plugin,
  Sessions,
} from "@pico/plugin-api";
import { firstRun, s1, tools } from "../test/conversation.ts";
import { input } from "../test/fixtures.ts";
import { type CallView, Echo, echo, handlers, seen, viewOf } from "../test/plugins.ts";
import { probe } from "../test/probe.ts";
import { type Answer, Script, script } from "../test/script.ts";
import {
  type Answer as Scripted,
  call,
  linesOf,
  models,
  reply,
  runEnds,
  scripted,
  text,
  transcriptOnce,
} from "../test/scripted.ts";

type Definition = NonNullable<Parameters<typeof probe>[0]["plugins"]>[number];

const Notes = Plugin.api("test/notes", {
  actions: {
    add: Action.command({
      description: "Add a note.",
      expose: "eager",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({ count: Schema.Int }),
    }),
    fail: Action.command({
      description: "Add a note to a full notebook.",
      expose: "eager",
      input: Schema.Struct({}),
      output: Schema.Struct({}),
    }),
  },
});

const notes = (added: Ref.Ref<number>) =>
  Plugin.define(Notes, {
    setup: () =>
      Effect.succeed({
        add: {
          run: () =>
            Effect.map(
              Ref.updateAndGet(added, (count) => count + 1),
              (count) => ({ count }),
            ),
          render: ({ count }) => `${count} notes`,
        },
        fail: { run: () => Effect.fail(ActionFailed.failed("the notebook is full")) },
      }),
  });

const Counter = Plugin.api("test/counter", {
  actions: {
    hidden: Action.command({
      description: "Count, for plugins only.",
      expose: "never",
      input: Schema.Struct({}),
      output: Schema.Struct({}),
    }),
    shown: Action.command({
      description: "Count.",
      expose: "eager",
      input: Schema.Struct({}),
      output: Schema.Struct({}),
    }),
    nest: Action.command({
      description: "Count, then call actions by name.",
      expose: "eager",
      delegates: true,
      input: Schema.Struct({}),
      output: Schema.Struct({}),
    }),
  },
});

const counter = (runs: Ref.Ref<number>) => {
  const count = {
    run: () =>
      Effect.as(
        Ref.update(runs, (n) => n + 1),
        {},
      ),
  };
  return Plugin.define(Counter, {
    setup: () => Effect.succeed({ hidden: count, shown: count, nest: count }),
  });
};

const withoutShown = Plugin.define(Plugin.api("test/profile", {}), {
  setup: () =>
    Hooks.context({
      init: (context) =>
        Effect.succeed({
          ...context,
          actions: context.actions.filter(
            ({ name }) => name !== Counter.actions.shown.name && name !== Counter.actions.nest.name,
          ),
        }),
      entry: (context) => Effect.succeed(context),
    }),
});

const Raw = Plugin.api("test/raw", {
  actions: {
    run: Action.command({
      description: "Call echo_echo with input that is not JSON.",
      expose: "eager",
      delegates: true,
      input: Schema.Struct({}),
      output: Schema.Struct({ text: Schema.String }),
    }),
  },
});

const raw = Plugin.define(Raw, {
  setup: () =>
    Effect.succeed({
      run: {
        run: () =>
          Effect.map(Delegate.call("echo_echo", { text: Number.NaN }), ({ text }) => ({ text })),
      },
    }),
});

const decided = (log: Ref.Ref<ReadonlyArray<string>>) =>
  handlers(Plugin.api("test/audit", {}), [
    {
      handler: (call, input) =>
        Effect.as(
          Ref.update(log, (names) => [...names, call.action]),
          Decision.continue(input),
        ),
    },
  ]);

const delegated = (entries: ReadonlyArray<Entry>) =>
  entries.flatMap((entry) =>
    entry.kind === "action-result" && entry.data._tag === "Nested" ? [entry.data] : [],
  );

const session = (answers: ReadonlyArray<Scripted>, plugins: ReadonlyArray<Definition>) =>
  Effect.gen(function* () {
    const provider = yield* scripted();
    yield* provider.answer(...answers);
    return { provider, plugins: [provider.plugin, models(), ...plugins] };
  });

const steps = (...named: ReadonlyArray<readonly [string, Schema.Json]>) => ({
  steps: named.map(([action, stepInput]) => ({ action, input: stepInput })),
});

describe("Delegate.call in a call the model made", () => {
  it.effect(
    "runs the action once, appends one Nested row, and hands back the text the model reads",
    () =>
      Effect.gen(function* () {
        const added = yield* Ref.make(0);
        const heard = yield* Ref.make<ReadonlyArray<Answer>>([]);
        const { provider, plugins } = yield* session(
          [
            reply(
              call(
                "c1",
                "script_run",
                steps(
                  ["notes_add", { text: "Buy toner." }],
                  ["notes_fail", {}],
                  ["seen_seen", {}],
                  ["tools_whoami", {}],
                  ["notes_add", { text: 7 }],
                ),
              ),
            ),
            reply(text("Done.")),
          ],
          [notes(added), seen, tools, script((answers) => Ref.set(heard, answers))],
        );
        const entries = yield* firstRun.pipe(Effect.provide(probe({ plugins })));
        const by = { _tag: "Model", reply: 3, seen: 2 };
        expect(delegated(entries)).toStrictEqual([
          {
            _tag: "Nested",
            call: "c1/1",
            parent: "c1",
            action: "notes_add",
            input: { text: "Buy toner." },
            outcome: { _tag: "Success", output: { count: 1 } },
          },
          {
            _tag: "Nested",
            call: "c1/2",
            parent: "c1",
            action: "notes_fail",
            input: {},
            outcome: { _tag: "Failure", code: "failed", message: "the notebook is full" },
          },
          {
            _tag: "Nested",
            call: "c1/3",
            parent: "c1",
            action: "seen_seen",
            input: {},
            outcome: { _tag: "Success", output: { id: "c1/3", by, root: by, parent: "c1" } },
          },
          {
            _tag: "Nested",
            call: "c1/4",
            parent: "c1",
            action: "tools_whoami",
            input: {},
            outcome: { _tag: "Success", output: { id: "c1/4", session: s1, by, root: by } },
          },
          {
            _tag: "Nested",
            call: "c1/5",
            parent: "c1",
            action: "notes_add",
            input: { text: 7 },
            outcome: {
              _tag: "Failure",
              code: "invalid",
              message: expect.stringMatching(/^notes_add rejects its input: /u),
            },
          },
        ]);
        expect(
          linesOf(entries)
            .slice(2, 9)
            .map((line) => line.split(" ")[0]),
        ).toStrictEqual(["Reply", "nested", "nested", "nested", "nested", "nested", "result"]);
        expect((yield* Ref.get(heard)).map(({ text: body }) => body)).toStrictEqual([
          "1 notes",
          "failed: the notebook is full",
          '{"id":"c1/3","by":{"_tag":"Model","reply":3,"seen":2},"root":{"_tag":"Model","reply":3,"seen":2},"parent":"c1"}',
          `{"id":"c1/4","session":"${s1}","by":{"_tag":"Model","reply":3,"seen":2},"root":{"_tag":"Model","reply":3,"seen":2}}`,
          expect.stringMatching(/^invalid: notes_add rejects its input: /u),
        ]);
        expect(yield* Ref.get(added)).toBe(1);
        expect(
          provider.received[1]?.messages.map(({ role, seq }) => ({ role, seq })),
        ).toStrictEqual([
          { role: "user", seq: 1 },
          { role: "assistant", seq: 3 },
          { role: "result", seq: 9 },
        ]);
      }),
  );

  it.effect("is decided by action.call handlers that see root Model and the parent call", () =>
    Effect.gen(function* () {
      const views = yield* Ref.make<ReadonlyArray<CallView>>([]);
      const heard = yield* Ref.make<ReadonlyArray<Answer>>([]);
      const block: ActionCallHandler = (seenCall) =>
        Effect.as(
          Ref.update(views, (all) => [...all, viewOf(seenCall)]),
          Decision.block("Models may not echo."),
        );
      const guard = handlers(Plugin.api("test/guard", {}), [
        {
          rule: {
            _tag: "And",
            rules: [
              { _tag: "Eq", target: "/action", is: "echo_echo" },
              { _tag: "Eq", target: "/root/_tag", is: "Model" },
            ],
          },
          handler: block,
        },
      ]);
      const { plugins } = yield* session(
        [
          reply(call("c1", "script_run", steps(["echo_echo", { text: "Hi" }]))),
          reply(text("Done.")),
        ],
        [echo, guard, script((answers) => Ref.set(heard, answers))],
      );
      const { entries, direct } = yield* Effect.gen(function* () {
        const entries = yield* firstRun;
        return { entries, direct: yield* Actions.call(Echo.actions.echo, { text: "Hi" }) };
      }).pipe(Effect.provide(probe({ plugins, requires: [Echo] })));
      expect(linesOf(entries)[3]).toBe(
        'nested c1/1 of c1 echo_echo {"text":"Hi"} => denied: Models may not echo.',
      );
      expect((yield* Ref.get(heard)).map(({ text: body }) => body)).toStrictEqual([
        "denied: Models may not echo.",
      ]);
      const by = { _tag: "Model", reply: 3, seen: 2 };
      expect(yield* Ref.get(views)).toStrictEqual([{ id: "c1/1", by, root: by, parent: "c1" }]);
      expect(direct).toStrictEqual({ text: "Hi" });
    }),
  );

  it.effect(
    "gives invalid without any action.call handler or handler for an unknown action, one the model was not offered, one never exposed, or one that delegates",
    () =>
      Effect.gen(function* () {
        const runs = yield* Ref.make(0);
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const heard = yield* Ref.make<ReadonlyArray<Answer>>([]);
        const { plugins } = yield* session(
          [
            reply(
              call(
                "c1",
                "script_run",
                steps(
                  ["notes_remove", {}],
                  ["echo/echo", {}],
                  ["script/run", {}],
                  ["counter_hidden", {}],
                  ["counter_shown", {}],
                  ["counter_nest", {}],
                  ["script_run", { steps: [] }],
                  ["", {}],
                ),
              ),
              call("c2", "raw_run", {}),
            ),
            reply(text("Done.")),
          ],
          [
            counter(runs),
            withoutShown,
            echo,
            raw,
            decided(log),
            script((answers) => Ref.set(heard, answers)),
          ],
        );
        const entries = yield* firstRun.pipe(Effect.provide(probe({ plugins })));
        const texts = [
          "invalid: unknown action notes_remove",
          "invalid: unknown action echo/echo; closest offered: echo_echo",
          "invalid: unknown action script/run",
          "invalid: counter_hidden was not offered to the model",
          "invalid: counter_shown was not offered to the model",
          "invalid: counter_nest was not offered to the model",
          "invalid: script_run calls actions by name itself, so it cannot be called from inside another call; call the action you want by its own name",
        ];
        expect(
          delegated(entries).map(({ action, outcome }) => ({ action, outcome })),
        ).toStrictEqual(
          [
            "notes_remove",
            "echo/echo",
            "script/run",
            "counter_hidden",
            "counter_shown",
            "counter_nest",
            "script_run",
          ].map((action, at) => ({
            action,
            outcome: { _tag: "Failure", code: "invalid", message: texts[at]?.slice(9) },
          })),
        );
        expect((yield* Ref.get(heard)).map(({ text: body }) => body)).toStrictEqual([
          ...texts,
          "invalid: Delegate.call needs an action name",
        ]);
        expect(linesOf(entries)[11]).toBe(
          'result c2 {"text":"invalid: echo_echo rejects its input: it is not JSON"}',
        );
        expect(yield* Ref.get(runs)).toBe(0);
        expect(yield* Ref.get(log)).toStrictEqual(["script_run", "raw_run"]);
      }),
  );

  it.effect("runs calls made together at once, each with its own child id and row", () =>
    Effect.gen(function* () {
      const open = yield* Deferred.make<void>();
      const Gate = Plugin.api("test/gate", {
        actions: {
          hold: Action.command({
            description: "Wait for the gate to open.",
            expose: "eager",
            input: Schema.Struct({}),
            output: Schema.Struct({}),
          }),
        },
      });
      const gate = Plugin.define(Gate, {
        setup: () => Effect.succeed({ hold: { run: () => Effect.as(Deferred.await(open), {}) } }),
      });
      const { plugins } = yield* session(
        [
          reply(
            call("c1", "script_run", {
              ...steps(["gate_hold", {}], ["echo_echo", { text: "Hi" }]),
              together: true,
            }),
          ),
          reply(text("Done.")),
        ],
        [echo, gate, script()],
      );
      const lines = yield* Effect.gen(function* () {
        yield* Sessions.create({ id: s1, cwd: "/work/S1" });
        yield* Sessions.send(s1, input("N1", "Is the printer back?"));
        yield* transcriptOnce(s1, (entries) => delegated(entries).length === 1);
        yield* Deferred.succeed(open, undefined);
        return linesOf(yield* transcriptOnce(s1, runEnds(1)));
      }).pipe(Effect.provide(probe({ plugins })));
      expect(lines.slice(3, 5)).toStrictEqual([
        'nested c1/2 of c1 echo_echo {"text":"Hi"} => {"text":"Hi"}',
        "nested c1/1 of c1 gate_hold {} => {}",
      ]);
      expect(lines.slice(6)).toStrictEqual(["Reply Done.", "run-end Done"]);
    }),
  );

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

describe("Delegate.call in a call a plugin made", () => {
  it.effect(
    "gives invalid without running anything or writing a row, also inside a model's call",
    () =>
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const Relay = Plugin.api("test/relay", {
          actions: {
            run: Action.command({
              description: "Run a script for the model.",
              expose: "eager",
              session: true,
              input: Schema.Struct({}),
              output: Schema.Array(Schema.String),
            }),
          },
        });
        const relay = Plugin.define(Relay, {
          requires: [Script],
          setup: () =>
            Effect.succeed({
              run: {
                run: (_input, { session: id }) =>
                  Effect.map(
                    Actions.call(Script.actions.run, steps(["echo_echo", { text: "Hi" }]), {
                      session: id,
                    }),
                    (answers) => answers.map(({ text: body }) => body),
                  ).pipe(Effect.orDie),
              },
            }),
        });
        const { plugins } = yield* session(
          [reply(call("c1", "relay_run", {})), reply(text("Done."))],
          [echo, relay, decided(log), script()],
        );
        const { entries, answers } = yield* Effect.gen(function* () {
          const answers = yield* Actions.call(
            Script.actions.run,
            steps(["echo_echo", { text: "Hi" }]),
          );
          return { entries: yield* firstRun, answers };
        }).pipe(Effect.provide(probe({ plugins, requires: [Script] })));
        const refused = "invalid: Delegate needs a call the model made";
        expect(answers).toStrictEqual([
          {
            outcome: {
              _tag: "Failure",
              code: "invalid",
              message: "Delegate needs a call the model made",
            },
            text: refused,
          },
        ]);
        expect(linesOf(entries).slice(2, 4)).toStrictEqual([
          "Reply c1:relay_run",
          'result c1 ["invalid: Delegate needs a call the model made"]',
        ]);
        expect(delegated(entries)).toStrictEqual([]);
        expect(yield* Ref.get(log)).toStrictEqual(["script_run", "relay_run", "script_run"]);
      }),
  );
});
