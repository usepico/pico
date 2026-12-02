import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import {
  Action,
  ActionFailed,
  Actions,
  Decision,
  Hooks,
  Plugin,
  type Rule,
} from "@pico/plugin-api";
import { sessionId } from "../test/fixtures.ts";
import { probe } from "../test/probe.ts";

const Work = Plugin.api("test/work", {
  actions: {
    fail: Action.command({
      description: "Fail with ActionFailed.",
      input: Schema.Struct({}),
      output: Schema.Struct({}),
    }),
    crash: Action.command({
      description: "Die.",
      input: Schema.Struct({}),
      output: Schema.Struct({}),
    }),
    odd: Action.query({
      description: "Return output its schema rejects.",
      input: Schema.Struct({}),
      output: Schema.Int,
    }),
    note: Action.command({
      description: "Return the note it got.",
      input: Schema.Struct({ text: Schema.NonEmptyString }),
      output: Schema.Struct({ text: Schema.String }),
    }),
    relay: Action.command({
      description: "Add the note through work_note and let its failure through.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({ text: Schema.String }),
    }),
    "relay-fixed": Action.command({
      description: "Run work_fixed with the input it got and let its failure through.",
      input: Schema.Struct({ seconds: Schema.Finite }),
      output: Schema.Struct({}),
    }),
    session: Action.query({
      description: "Needs a session.",
      session: true,
      input: Schema.Struct({}),
      output: Schema.String,
    }),
    sleep: Action.command({
      description: "Sleep `seconds`, with the core's default timeout.",
      input: Schema.Struct({ seconds: Schema.Finite }),
      output: Schema.Struct({}),
    }),
    fixed: Action.command({
      description: "Sleep `seconds`, with a fixed timeout of 2 seconds.",
      timeout: Duration.seconds(2),
      input: Schema.Struct({ seconds: Schema.Finite }),
      output: Schema.Struct({}),
    }),
    measured: Action.command({
      description: "Sleep `seconds`, with a timeout of `limit` seconds.",
      input: Schema.Struct({ seconds: Schema.Finite, limit: Schema.Finite }),
      output: Schema.Struct({}),
    }),
  },
});

const sleep = ({ seconds }: { readonly seconds: number }) =>
  Effect.as(Effect.sleep(Duration.seconds(seconds)), {});

const work = Plugin.define(Work, {
  setup: () =>
    Effect.succeed({
      fail: { run: () => Effect.fail(ActionFailed.failed("the printer is offline")) },
      crash: { run: () => Effect.die(new Error("the spool file is corrupt")) },
      odd: { run: () => Effect.succeed(1.5) },
      note: { run: (input) => Effect.succeed(input) },
      relay: { run: (input) => Actions.call(Work.actions.note, input) },
      "relay-fixed": { run: (input) => Actions.call(Work.actions.fixed, input) },
      session: { run: (_input, call) => Effect.succeed(call.session) },
      sleep: { run: sleep },
      fixed: { run: sleep },
      measured: {
        run: sleep,
        timeout: ({ limit }) => Duration.seconds(limit),
      },
    }),
});

const hook = (rule: Rule, decide: (input: Schema.Json) => Effect.Effect<Decision>) =>
  Plugin.define(Plugin.api("test/hook", {}), {
    setup: () =>
      Hooks.actionCall.on(rule, (_call, input) => decide(input), {
        timeout: Duration.seconds(30),
      }),
  });

const withWork = <A, E>(
  body: Effect.Effect<A, E, Actions>,
  plugins: ReadonlyArray<ReturnType<typeof hook>> = [],
) => Effect.provide(body, probe({ plugins: [work, ...plugins], requires: [Work] }));

const failure = <A, R>(effect: Effect.Effect<A, ActionFailed, R>) =>
  Effect.match(effect, {
    onSuccess: () => "succeeded",
    onFailure: (error) => `${error.reason._tag}: ${error.reason.message}`,
  });

interface Logged {
  readonly level: string;
  readonly message: unknown;
}

const logged = <A, E, R>(body: (logs: ReadonlyArray<Logged>) => Effect.Effect<A, E, R>) => {
  const logs: Logged[] = [];
  const collector = Logger.make<unknown, void>(({ logLevel, message }) => {
    logs.push({ level: logLevel, message });
  });
  return Effect.provide(body(logs), Logger.layer([collector]));
};

const timesOut = (call: Effect.Effect<unknown, ActionFailed, Actions>, after: Duration.Input) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(failure(call));
    yield* TestClock.adjust(Duration.subtract(Duration.fromInputUnsafe(after), Duration.millis(1)));
    const early = fiber.pollUnsafe();
    yield* TestClock.adjust(Duration.millis(1));
    return { early, message: yield* Fiber.join(fiber) };
  });

describe("an action call's outcome", () => {
  it.effect(
    "reaches a typed caller as an ActionFailed whose reason Effect.catchReason matches",
    () =>
      withWork(
        Effect.gen(function* () {
          const failed = yield* Actions.call(Work.actions.fail, {}).pipe(
            Effect.catchReason("ActionFailed", "Failed", (reason) =>
              Effect.succeed(reason.message),
            ),
          );
          const invalid = yield* Actions.call(Work.actions.note, { text: "" }).pipe(
            Effect.catchReason("ActionFailed", "Invalid", (reason) =>
              Effect.succeed(reason.message),
            ),
          );
          const denied = yield* Actions.call(Work.actions.note, { text: "blocked" }).pipe(
            Effect.catchReason("ActionFailed", "Denied", (reason) =>
              Effect.succeed(reason.message),
            ),
          );
          const late = yield* Effect.forkChild(
            Actions.call(Work.actions.fixed, { seconds: 60 }).pipe(
              Effect.catchReason("ActionFailed", "Timeout", (reason) =>
                Effect.succeed(reason.message),
              ),
            ),
          );
          yield* TestClock.adjust("2 seconds");
          expect([failed, invalid, denied, yield* Fiber.join(late)]).toStrictEqual([
            "the printer is offline",
            expect.stringMatching(/^work_note rejects its input: /u),
            "Notes are paused.",
            "work_fixed ran longer than 2s; it may or may not have taken effect",
          ]);
          const error = yield* Effect.flip(Actions.call(Work.actions.fail, {}));
          expect(error.message).toBe(error.reason.message);
        }),
        [
          hook({ _tag: "Eq", target: "/input/text", is: "blocked" }, () =>
            Effect.succeed(Decision.block("Notes are paused.")),
          ),
        ],
      ),
  );

  it.effect(
    "is failed with the callee's message when a handler lets a callee's ActionFailed through, whatever its reason",
    () =>
      withWork(
        Effect.gen(function* () {
          const late = yield* Effect.forkChild(
            failure(Actions.call(Work.actions["relay-fixed"], { seconds: 60 })),
          );
          yield* TestClock.adjust("2 seconds");
          expect([
            yield* failure(Actions.call(Work.actions.relay, { text: "blocked" })),
            yield* failure(Actions.call(Work.actions.relay, { text: "" })),
            yield* Fiber.join(late),
          ]).toStrictEqual([
            "Failed: Notes are paused.",
            expect.stringMatching(/^Failed: work_note rejects its input: /u),
            "Failed: work_fixed ran longer than 2s; it may or may not have taken effect",
          ]);
        }),
        [
          hook(
            {
              _tag: "And",
              rules: [
                { _tag: "Eq", target: "/action", is: "work_note" },
                { _tag: "Eq", target: "/input/text", is: "blocked" },
              ],
            },
            () => Effect.succeed(Decision.block("Notes are paused.")),
          ),
        ],
      ),
  );

  it.effect("is failed with the handler's own message when it fails with ActionFailed", () =>
    withWork(
      Effect.gen(function* () {
        expect(yield* failure(Actions.call(Work.actions.fail, {}))).toBe(
          "Failed: the printer is offline",
        );
      }),
    ),
  );

  it.effect("is failed when the handler dies, and the defect is logged as an error", () =>
    logged((logs) =>
      withWork(
        Effect.gen(function* () {
          expect(yield* failure(Actions.call(Work.actions.crash, {}))).toBe(
            "Failed: the spool file is corrupt",
          );
          expect(logs.map(({ level }) => level)).toStrictEqual(["Error"]);
        }),
      ),
    ),
  );

  it.effect("is failed, and logged, when the handler returns output its schema rejects", () =>
    logged((logs) =>
      withWork(
        Effect.gen(function* () {
          expect(yield* failure(Actions.call(Work.actions.odd, {}))).toBe(
            "Failed: work_odd returned output its schema rejects",
          );
          expect(logs.map(({ level }) => level)).toStrictEqual(["Error"]);
        }),
      ),
    ),
  );

  it.effect("is denied with the message of the action.call handler that blocks it", () =>
    withWork(
      Effect.gen(function* () {
        expect(yield* failure(Actions.call(Work.actions.note, { text: "Hi" }))).toBe(
          "Denied: notes are paused",
        );
      }),
      [
        hook({ _tag: "Exists", target: "/input" }, () =>
          Effect.succeed(Decision.block("notes are paused")),
        ),
      ],
    ),
  );

  it.effect("is invalid when the input the handlers leave has a field the schema lacks", () =>
    withWork(
      Effect.gen(function* () {
        expect(yield* failure(Actions.call(Work.actions.note, { text: "Hi" }))).toMatch(
          /^Invalid: work_note rejects its input: /u,
        );
      }),
      [
        hook({ _tag: "Exists", target: "/input" }, () =>
          Effect.succeed(Decision.continue({ text: "Hi", tag: "urgent" })),
        ),
      ],
    ),
  );

  it.effect("is invalid when a typed input carries a field the schema lacks", () =>
    withWork(
      Effect.gen(function* () {
        const input = { text: "Hi", tag: "urgent" };
        expect(yield* failure(Actions.call(Work.actions.note, input))).toMatch(
          /^Invalid: work_note rejects its input: /u,
        );
      }),
    ),
  );

  it.effect(
    "is invalid after the action.call handlers saw a typed input that fails its schema",
    () =>
      Effect.gen(function* () {
        const seen: Schema.Json[] = [];
        yield* withWork(
          Effect.gen(function* () {
            expect(yield* failure(Actions.call(Work.actions.note, { text: "" }))).toMatch(
              /^Invalid: work_note rejects its input: /u,
            );
            expect(seen).toStrictEqual([{ text: "" }]);
          }),
          [
            hook({ _tag: "Exists", target: "/input" }, (input) =>
              Effect.sync(() => {
                seen.push(input);
                return Decision.continue(input);
              }),
            ),
          ],
        );
      }),
  );

  it.effect("runs once an action.call handler repairs a typed input that fails its schema", () =>
    withWork(
      Effect.gen(function* () {
        expect(yield* Actions.call(Work.actions.note, { text: "" })).toStrictEqual({
          text: "Untitled",
        });
      }),
      [
        hook({ _tag: "Eq", target: "/input/text", is: "" }, () =>
          Effect.succeed(Decision.continue({ text: "Untitled" })),
        ),
      ],
    ),
  );

  it.effect(
    "is denied when an action.call handler blocks a typed input that fails its schema",
    () =>
      withWork(
        Effect.gen(function* () {
          expect(yield* failure(Actions.call(Work.actions.note, { text: "" }))).toBe(
            "Denied: a note needs text",
          );
        }),
        [
          hook({ _tag: "Eq", target: "/input/text", is: "" }, () =>
            Effect.succeed(Decision.block("a note needs text")),
          ),
        ],
      ),
  );

  it.effect("is invalid for an action that needs a session when the call carries none", () =>
    withWork(
      Effect.gen(function* () {
        // @ts-expect-error: the type requires a session for an action that declares session: true
        const call = Actions.call(Work.actions.session, {});
        expect(yield* failure(call)).toBe("Invalid: work_session needs a session");
        const s1 = sessionId("S1");
        expect(yield* Actions.call(Work.actions.session, {}, { session: s1 })).toBe(s1);
      }),
    ),
  );

  it.effect("is timeout after the core's 10 minutes when neither caller nor action set one", () =>
    withWork(
      Effect.gen(function* () {
        expect(
          yield* timesOut(Actions.call(Work.actions.sleep, { seconds: 3600 }), "10 minutes"),
        ).toStrictEqual({
          early: undefined,
          message: "Timeout: work_sleep ran longer than 10m; it may or may not have taken effect",
        });
      }),
    ),
  );

  it.effect("is timeout after the action's fixed timeout", () =>
    withWork(
      Effect.gen(function* () {
        expect(
          yield* timesOut(Actions.call(Work.actions.fixed, { seconds: 60 }), "2 seconds"),
        ).toStrictEqual({
          early: undefined,
          message: "Timeout: work_fixed ran longer than 2s; it may or may not have taken effect",
        });
      }),
    ),
  );

  it.effect("is timeout after the timeout the action computes from its input", () =>
    withWork(
      Effect.gen(function* () {
        const call = Actions.call(Work.actions.measured, { seconds: 60, limit: 5 });
        expect(yield* timesOut(call, "5 seconds")).toStrictEqual({
          early: undefined,
          message: "Timeout: work_measured ran longer than 5s; it may or may not have taken effect",
        });
      }),
    ),
  );

  it.effect("is timeout after the caller's timeout, which wins over the action's own", () =>
    withWork(
      Effect.gen(function* () {
        const shorter = Actions.call(
          Work.actions.fixed,
          { seconds: 60 },
          { timeout: Duration.seconds(1) },
        );
        expect(yield* timesOut(shorter, "1 second")).toStrictEqual({
          early: undefined,
          message: "Timeout: work_fixed ran longer than 1s; it may or may not have taken effect",
        });
        const longer = Actions.call(
          Work.actions.measured,
          { seconds: 4, limit: 1 },
          { timeout: Duration.seconds(5) },
        );
        const fiber = yield* Effect.forkChild(longer);
        yield* TestClock.adjust("4 seconds");
        expect(yield* Fiber.join(fiber)).toStrictEqual({});
      }),
    ),
  );

  it.effect("starts the action's timeout after the action.call handlers decide", () =>
    withWork(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(Actions.call(Work.actions.fixed, { seconds: 1.5 }));
        yield* TestClock.adjust("6500 millis");
        expect(yield* Fiber.join(fiber)).toStrictEqual({});
      }),
      [
        hook({ _tag: "Eq", target: "/action", is: "work_fixed" }, (input) =>
          Effect.as(Effect.sleep("5 seconds"), Decision.continue(input)),
        ),
      ],
    ),
  );
});
