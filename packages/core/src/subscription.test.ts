import { describe, expect, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Core from "@pico/core";
import {
  Action,
  ActionFailed,
  Actions,
  Decision,
  Denied,
  Hooks,
  Invalid,
  Plugin,
  type Rule,
  Sessions,
  Timeout,
} from "@pico/plugin-api";
import { errors, firstRun, s1 } from "../test/conversation.ts";
import { tempFile } from "../test/fixtures.ts";
import { type CallView, handlers, plugin, settled, viewOf } from "../test/plugins.ts";
import { probe } from "../test/probe.ts";
import { script } from "../test/script.ts";
import { call, linesOf, models, reply, scripted, text } from "../test/scripted.ts";

const client = { _tag: "Client" } as const;

const Door = Plugin.api("test/door", {
  actions: {
    wait: Action.command({
      description: "Wait until the test opens the door.",
      output: Schema.Struct({}),
    }),
    note: Action.command({
      description: "Record the call as its handler sees it.",
      expose: "never",
      output: Schema.Struct({}),
    }),
  },
});

const Reasons = Schema.Literals(["Denied", "Timeout", "Invalid"]);

const Feed = Plugin.api("test/feed", {
  actions: {
    ticks: Action.query({
      description: "Numbered ticks after `after`, up to `until` when it is given.",
      stream: true,
      input: Schema.Struct({ after: Schema.Int, until: Schema.optionalKey(Schema.Int) }),
      output: Schema.Struct({ n: Schema.FiniteFromString }),
    }),
    seen: Action.query({
      description: "The call as its handler sees it.",
      stream: true,
      output: Schema.Struct({ id: Schema.String, by: Schema.Json, root: Schema.Json }),
    }),
    released: Action.query({
      description: "Give one reading from a resource whose release calls door_note.",
      stream: true,
      output: Schema.Struct({ level: Schema.Number }),
    }),
    held: Action.query({
      description: "Wait at the door in the background, say so once, and never end.",
      stream: true,
      session: true,
      output: Schema.Struct({ session: Schema.String }),
    }),
    broken: Action.query({
      description: "Give one reading, then fail with the reason the input names.",
      stream: true,
      input: Schema.Struct({ reason: Reasons }),
      output: Schema.Struct({ level: Schema.Number }),
    }),
    spoiled: Action.query({
      description: "Give one reading, then end as the input says.",
      stream: true,
      input: Schema.Struct({ with: Schema.Literals(["defect", "off-schema", "not JSON"]) }),
      output: Schema.Struct({ level: Schema.Number }),
    }),
    tagged: Action.query({
      description: "Stream nothing, behind an input decoder that dies.",
      stream: true,
      input: Schema.Struct({
        tag: Schema.String.pipe(
          Schema.decodeTo(
            Schema.String,
            SchemaTransformation.transformEffect<string, string>({
              decode: () => Effect.die(new Error("the tag reader exploded")),
              encode: (tag) => Effect.succeed(tag),
            }),
          ),
        ),
      }),
      output: Schema.Struct({}),
    }),
    count: Action.query({
      description: "A query that does not stream.",
      output: Schema.Struct({ count: Schema.Int }),
    }),
  },
});

interface Gate {
  readonly entered: Deferred.Deferred<void>;
  readonly interrupted: Deferred.Deferred<void>;
  readonly stopped: Deferred.Deferred<void>;
  readonly noted: Deferred.Deferred<CallView>;
}

const gate = Effect.all({
  entered: Deferred.make<void>(),
  interrupted: Deferred.make<void>(),
  stopped: Deferred.make<void>(),
  noted: Deferred.make<CallView>(),
});

const door = ({ entered, interrupted, noted }: Gate) =>
  Plugin.define(Door, {
    setup: () =>
      Effect.succeed({
        wait: {
          run: () =>
            Deferred.succeed(entered, undefined).pipe(
              Effect.andThen(Effect.never),
              Effect.onInterrupt(() => Deferred.succeed(interrupted, undefined)),
            ),
        },
        note: { run: (_input, call) => Effect.as(Deferred.succeed(noted, viewOf(call)), {}) },
      }),
  });

const failedWith = {
  Denied: (message: string) => new ActionFailed({ reason: new Denied({ message }) }),
  Timeout: (message: string) => new ActionFailed({ reason: new Timeout({ message }) }),
  Invalid: (message: string) => new ActionFailed({ reason: new Invalid({ message }) }),
};

const feed = (opened: Gate) =>
  Plugin.define(Feed, {
    requires: [Door],
    setup: () =>
      Effect.succeed({
        ticks: {
          run: ({ after, until }) =>
            Stream.iterate(after + 1, (n) => n + 1).pipe(
              Stream.takeWhile((n) => until === undefined || n <= until),
              Stream.map((n) => ({ n })),
            ),
        },
        seen: { run: (_input, call) => Stream.make(viewOf(call)) },
        released: {
          run: () =>
            Stream.unwrap(
              Effect.as(
                Effect.acquireRelease(Effect.void, () =>
                  Effect.ignore(Actions.call(Door.actions.note, {})),
                ),
                Stream.make({ level: 40 }),
              ),
            ),
        },
        held: {
          run: (_input, call) =>
            Stream.fromEffect(
              Effect.forkDetach(Actions.call(Door.actions.wait, {}), {
                startImmediately: true,
              }).pipe(Effect.andThen(Deferred.await(opened.entered))),
            ).pipe(
              Stream.as({ session: call.session }),
              Stream.concat(Stream.never),
              Stream.ensuring(Deferred.succeed(opened.stopped, undefined)),
            ),
        },
        broken: {
          run: ({ reason }) =>
            Stream.make({ level: 40 }).pipe(
              Stream.concat(Stream.fail(failedWith[reason]("the toner sensor is unplugged"))),
            ),
        },
        spoiled: {
          run: (input) =>
            Stream.make({ level: 40 }).pipe(
              Stream.concat(
                input.with === "defect"
                  ? Stream.die(new Error("the spool file is corrupt"))
                  : Stream.make(
                      input.with === "not JSON"
                        ? { level: Number.NaN }
                        : ({ level: "low" } as unknown as { level: number }),
                    ),
              ),
            ),
        },
        tagged: { run: () => Stream.empty },
        count: { run: () => Effect.succeed({ count: 3 }) },
      }),
  });

const withFeed = <A, E, R>(
  body: (opened: Gate) => Effect.Effect<A, E, R>,
  more: NonNullable<Parameters<typeof probe>[0]["plugins"]> = [],
) =>
  Effect.flatMap(gate, (opened) =>
    Effect.provide(
      body(opened),
      probe({ plugins: [door(opened), feed(opened), ...more], requires: [Door, Feed] }),
    ),
  );

const ending = <A, R>(stream: Stream.Stream<A, ActionFailed, R>) =>
  Stream.runCollect(stream).pipe(
    Effect.match({
      onSuccess: (items) => `ended after ${items.length} items`,
      onFailure: (error) => `${error.reason._tag}: ${error.message}`,
    }),
  );

const rowsOf = (file: string) => {
  const db = new Database(file, { readonly: true });
  try {
    return {
      sessions: db.query("SELECT id FROM sessions ORDER BY id").all(),
      entries: db.query("SELECT seq, kind FROM entries ORDER BY seq").all(),
    };
  } finally {
    db.close();
  }
};

const onAction = (action: string, caller: "/by/_tag" | "/root/_tag"): Rule => ({
  _tag: "And",
  rules: [
    { _tag: "Eq", target: "/action", is: action },
    { _tag: "Eq", target: caller, is: "Client" },
  ],
});

describe("Core.Client subscribe", () => {
  it.effect(
    "streams a stream query's items in order, each encoded by its output schema, to a call by and root Client",
    () =>
      withFeed(() =>
        Effect.gen(function* () {
          const { subscribe, call } = yield* Core.Client;
          expect(
            yield* Stream.runCollect(subscribe("feed_ticks", { after: 3, until: 6 })),
          ).toStrictEqual([{ n: "4" }, { n: "5" }, { n: "6" }]);
          yield* call("feed_count", {});
          expect(yield* Stream.runCollect(subscribe("feed_seen", {}))).toStrictEqual([
            { id: "client-3", by: client, root: client },
          ]);
        }),
      ),
  );

  it.effect(
    "runs the action.call rules once before the handler starts: the handler gets a rule's rewritten input, and a Block on /by/_tag Client ends the subscription with Denied",
    () =>
      Effect.gen(function* () {
        const asked = yield* Ref.make(0);
        const rules = [
          handlers(Plugin.api("test/skip", {}), [
            {
              rule: { _tag: "Eq", target: "/action", is: "feed_ticks" },
              handler: (_call, input) =>
                Effect.as(
                  Ref.update(asked, (count) => count + 1),
                  Decision.continue({ ...Object(input), after: 10 }),
                ),
            },
          ]),
          handlers(Plugin.api("test/guard", {}), [
            {
              rule: onAction("feed_seen", "/by/_tag"),
              handler: () => Effect.succeed(Decision.block("Clients may not look.")),
            },
          ]),
        ];
        yield* withFeed(
          () =>
            Effect.gen(function* () {
              const { subscribe } = yield* Core.Client;
              expect(
                yield* Stream.runCollect(Stream.take(subscribe("feed_ticks", { after: 0 }), 3)),
              ).toStrictEqual([{ n: "11" }, { n: "12" }, { n: "13" }]);
              expect(yield* Ref.get(asked)).toBe(1);
              expect(yield* ending(subscribe("feed_seen", {}))).toBe(
                "Denied: Clients may not look.",
              );
            }),
          rules,
        );
      }),
  );

  it.effect(
    "refuses with Invalid a name no plugin registered, with the closest registered names",
    () =>
      withFeed(() =>
        Effect.gen(function* () {
          const { subscribe } = yield* Core.Client;
          expect(yield* ending(subscribe("feed_tick", { after: 0 }))).toBe(
            "Invalid: unknown action feed_tick; closest: feed_ticks",
          );
        }),
      ),
  );

  it.effect("refuses with Invalid an action that does not stream", () =>
    withFeed(() =>
      Effect.gen(function* () {
        const { subscribe } = yield* Core.Client;
        expect(yield* ending(subscribe("feed_count", {}))).toBe(
          "Invalid: feed_count is not a stream query, so it cannot be subscribed to; call it instead",
        );
      }),
    ),
  );

  it.effect("refuses with Invalid an action that needs a session when the client gives none", () =>
    withFeed(() =>
      Effect.gen(function* () {
        const { subscribe } = yield* Core.Client;
        expect(yield* ending(subscribe("feed_held", {}))).toBe(
          "Invalid: feed_held needs a session",
        );
      }),
    ),
  );

  it.effect("decodes the input with the action's schema, refusing extra fields with Invalid", () =>
    withFeed(() =>
      Effect.gen(function* () {
        const { subscribe } = yield* Core.Client;
        expect(yield* ending(subscribe("feed_ticks", { after: 0, loud: true }))).toBe(
          'Invalid: feed_ticks rejects its input: Expected no excess property\n  at ["loud"]',
        );
      }),
    ),
  );

  it.effect.each(["Denied", "Timeout", "Invalid"] as const)(
    "ends with Failed and the handler's message when the handler fails with %s",
    (reason) =>
      withFeed(() =>
        Effect.gen(function* () {
          const { subscribe } = yield* Core.Client;
          const items: Array<unknown> = [];
          const end = yield* ending(
            subscribe("feed_broken", { reason }).pipe(
              Stream.tap((item) => Effect.sync(() => items.push(item))),
            ),
          );
          expect(items).toStrictEqual([{ level: 40 }]);
          expect(end).toBe("Failed: the toner sensor is unplugged");
        }),
      ),
  );

  it.effect(
    "ends with Failed and logs it when an item does not fit the output schema or is not JSON, or the handler dies",
    () =>
      errors((logs) =>
        withFeed(() =>
          Effect.gen(function* () {
            const { subscribe } = yield* Core.Client;
            expect(yield* ending(subscribe("feed_spoiled", { with: "off-schema" }))).toBe(
              "Failed: feed_spoiled streamed an item its schema rejects",
            );
            expect(yield* ending(subscribe("feed_spoiled", { with: "not JSON" }))).toBe(
              "Failed: feed_spoiled streamed an item that is not JSON",
            );
            expect(yield* ending(subscribe("feed_spoiled", { with: "defect" }))).toBe(
              "Failed: the spool file is corrupt",
            );
            expect(logs).toStrictEqual([
              "feed_spoiled failed",
              "feed_spoiled failed",
              "feed_spoiled failed",
            ]);
          }),
        ),
      ),
  );

  it.effect("ends with Failed and logs it when the input decoder dies", () =>
    errors((logs) =>
      withFeed(() =>
        Effect.gen(function* () {
          const { subscribe } = yield* Core.Client;
          expect(yield* ending(subscribe("feed_tagged", { tag: "urgent" }))).toBe(
            "Failed: the tag reader exploded",
          );
          expect(logs).toStrictEqual(["feed_tagged failed"]);
        }),
      ),
    ),
  );

  it.effect(
    "stops the handler when the client interrupts, and ends the calls the handler made with it",
    () =>
      withFeed((opened) =>
        Effect.gen(function* () {
          const { subscribe } = yield* Core.Client;
          const items: Array<unknown> = [];
          const fiber = yield* Effect.forkChild(
            Stream.runForEach(subscribe("feed_held", {}, { session: s1 }), (item) =>
              Effect.sync(() => items.push(item)),
            ),
          );
          yield* Deferred.await(opened.entered);
          yield* Fiber.interrupt(fiber);
          expect(Exit.hasInterrupts(yield* Fiber.await(fiber))).toBe(true);
          expect(yield* Deferred.isDone(opened.stopped)).toBe(true);
          yield* Deferred.await(opened.interrupted);
        }),
      ),
  );

  it.effect(
    "counts as a call until the handler's resources are released after its stream ends: a call from a release is its child, with root Client",
    () =>
      withFeed((opened) =>
        Effect.gen(function* () {
          const { subscribe } = yield* Core.Client;
          expect(yield* Stream.runCollect(subscribe("feed_released", {}))).toStrictEqual([
            { level: 40 },
          ]);
          expect(yield* Deferred.await(opened.noted)).toStrictEqual({
            id: "client-1/1",
            by: plugin("test/feed"),
            root: client,
            parent: "client-1",
          });
        }),
      ),
  );

  it.effect(
    "ends an open subscription with an interrupt, not a clean end, when the core shuts down",
    () =>
      Effect.gen(function* () {
        const opened = yield* gate;
        const scope = yield* Scope.make();
        const core = yield* Layer.buildWithScope(
          probe({ plugins: [door(opened), feed(opened)] }),
          scope,
        );
        const fiber = yield* Effect.forkChild(
          Stream.runCollect(
            Context.get(core, Core.Client).subscribe("feed_held", {}, { session: s1 }),
          ),
        );
        yield* Deferred.await(opened.entered);
        yield* Scope.close(scope, Exit.void);
        const exit = yield* Fiber.await(fiber);
        expect(Exit.hasInterrupts(exit)).toBe(true);
        expect(yield* Deferred.isDone(opened.stopped)).toBe(true);
      }),
  );

  it.effect("writes nothing to pico.db", () =>
    Effect.gen(function* () {
      const database = yield* tempFile;
      const opened = yield* gate;
      yield* Effect.gen(function* () {
        yield* Sessions.create({ id: s1, cwd: "/work/S1" });
        const { subscribe } = yield* Core.Client;
        expect(
          yield* Stream.runCollect(Stream.take(subscribe("feed_held", {}, { session: s1 }), 1)),
        ).toStrictEqual([{ session: s1 }]);
        expect(
          yield* Stream.runCollect(subscribe("feed_ticks", { after: 0, until: 2 })),
        ).toStrictEqual([{ n: "1" }, { n: "2" }]);
      }).pipe(
        Effect.provide(
          probe({ database, plugins: [door(opened), feed(opened)], requires: [Door] }),
        ),
      );
      expect(rowsOf(database)).toStrictEqual({ sessions: [{ id: s1 }], entries: [] });
    }),
  );
});

describe("a stream query", () => {
  const ticks = { action: "feed_ticks", input: { after: 0 } };
  const refused =
    "invalid: feed_ticks is a stream query, which a client subscribes to; nothing can call it";

  it.effect("gets invalid from Client.call", () =>
    withFeed(() =>
      Effect.gen(function* () {
        const { call } = yield* Core.Client;
        expect(yield* call(ticks.action, ticks.input)).toStrictEqual({
          _tag: "Failure",
          code: "invalid",
          message: refused.slice("invalid: ".length),
        });
      }),
    ),
  );

  it.effect("gets Invalid from a plugin's Actions.call, which its type already rejects", () =>
    withFeed(() =>
      Effect.gen(function* () {
        const callable = Feed.actions.ticks as unknown as typeof Feed.actions.count;
        expect(yield* settled(Actions.call(callable, ticks.input as {}))).toBe(
          `Invalid: ${refused.slice("invalid: ".length)}`,
        );
      }),
    ),
  );

  const Offer = Plugin.api("test/offer", {});
  const offer = Plugin.define(Offer, {
    setup: () =>
      Hooks.context({
        init: (context) =>
          Effect.succeed({
            ...context,
            actions: [
              ...context.actions,
              {
                name: Feed.actions.ticks.name,
                description: Feed.actions.ticks.description,
                input: { type: "object" },
                expose: "eager" as const,
              },
            ],
          }),
        entry: (context) => Effect.succeed(context),
      }),
  });

  const conversation = (plugins: NonNullable<Parameters<typeof probe>[0]["plugins"]>) =>
    Effect.gen(function* () {
      const opened = yield* gate;
      const provider = yield* scripted();
      yield* provider.answer(
        reply(call("c1", ticks.action, ticks.input), call("c2", "script_run", { steps: [ticks] })),
        reply(text("Done.")),
      );
      const entries = yield* firstRun.pipe(
        Effect.provide(
          probe({
            plugins: [provider.plugin, models(), door(opened), feed(opened), script(), ...plugins],
          }),
        ),
      );
      return {
        offered: provider.received[0]?.actions.map(({ name }) => name),
        lines: linesOf(entries).filter(
          (line) => line.startsWith("result") || line.startsWith("nested"),
        ),
      };
    });

  it.effect("is never offered to the model", () =>
    Effect.gen(function* () {
      const { offered } = yield* conversation([]);
      expect(offered).toStrictEqual(["door_wait", "feed_count", "script_run"]);
    }),
  );

  it.effect(
    "gets invalid from a model's call and from a Delegate.call, even when a hook offers it",
    () =>
      Effect.gen(function* () {
        const { offered, lines } = yield* conversation([offer]);
        expect(offered).toStrictEqual(["door_wait", "feed_count", "script_run", "feed_ticks"]);
        expect(lines).toStrictEqual([
          `result c1 ${refused}`,
          `nested c2/1 of c2 feed_ticks {"after":0} => ${refused}`,
          `result c2 [{"outcome":{"_tag":"Failure","code":"invalid","message":"${refused.slice("invalid: ".length)}"},"text":"${refused}"}]`,
        ]);
      }),
  );
});
