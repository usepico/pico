import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import * as Schema from "effect/Schema";
import {
  Action,
  type Context,
  type Entry,
  Hooks,
  Plugin,
  type ProviderResult,
  type Seq,
  Sessions,
  Transcript,
} from "@pico/plugin-api";
import { input, sessionId, tempFile } from "../test/fixtures.ts";
import { probe } from "../test/probe.ts";
import {
  call,
  linesOf,
  model,
  models,
  reply,
  runEnds,
  scripted,
  text,
  transcriptOnce,
} from "../test/scripted.ts";

const s1 = sessionId("S1");
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

const NotesV1 = Plugin.api("test/notes", {
  actions: {
    add: Action.command({
      description: "Add a note.",
      expose: "eager",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({ count: Schema.Int }),
    }),
    list: Action.query({
      description: "List the notes.",
      input: Schema.Struct({}),
      output: Schema.Array(Schema.String),
    }),
    count: Action.query({
      description: "Count the notes.",
      expose: "eager",
      input: Schema.Struct({}),
      output: Schema.Struct({ count: Schema.Int }),
    }),
  },
});

const notesV1 = Plugin.define(NotesV1, {
  setup: () =>
    Effect.succeed({
      add: { run: () => Effect.succeed({ count: 1 }), render: ({ count }) => `${count} notes` },
      list: { run: () => Effect.succeed(["buy milk"]) },
      count: {
        run: () => Effect.succeed({ count: 1 }),
        render: (): string => {
          throw new Error("the template is missing");
        },
      },
    }),
});

const NotesV2 = Plugin.api("test/notes", {
  actions: {
    add: Action.command({
      description: "Add a note.",
      expose: "eager",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({ total: Schema.Int }),
    }),
  },
});

const notesV2 = Plugin.define(NotesV2, {
  setup: () =>
    Effect.succeed({
      add: { run: () => Effect.succeed({ total: 1 }), render: ({ total }) => `${total} in all` },
    }),
});

const notesOff = Plugin.define(NotesV1, { setup: () => Effect.fail("its database is locked") });

const seqOf = (entries: ReadonlyArray<Entry>, line: string): Seq => {
  const found = entries.find((entry) => linesOf([entry])[0] === line);
  if (found === undefined) throw new Error(`no entry ${line}`);
  return found.seq;
};

const user = (seq: Seq, body: string) => ({ role: "user", seq, parts: [text(body)] });
const result = (seq: Seq, id: string, failed: boolean, body: string) => ({
  role: "result",
  seq,
  call: id,
  failed,
  parts: [text(body)],
});

const conversation = (plugins: Parameters<typeof probe>[0]["plugins"] = [], database?: string) =>
  Effect.map(scripted(), (provider) => ({
    provider,
    layer: probe({
      plugins: [provider.plugin, models(), ...(plugins ?? [])],
      ...(database === undefined ? {} : { database }),
    }),
  }));

const turn = (
  provider: Effect.Success<ReturnType<typeof scripted>>,
  tag: string,
  body: string,
  answers: ReadonlyArray<ProviderResult>,
) =>
  Effect.gen(function* () {
    yield* provider.answer(...answers);
    if (!(yield* Sessions.exists(s1))) yield* Sessions.create({ id: s1, cwd: "/work/S1" });
    const before = (yield* Transcript.read(s1)).length;
    yield* Sessions.send(s1, input(tag, body));
    return yield* transcriptOnce(s1, (all) => runEnds(1)(all.slice(before)));
  });

describe("an empty Context", () => {
  it.effect(
    "holds the session row and every action not exposed never, sorted by name, and nothing else",
    () =>
      Effect.gen(function* () {
        const seen: Array<Context> = [];
        const First = Plugin.api("test/first", {});
        const Zeta = Plugin.api("test/zeta", {
          actions: {
            run: Action.command({
              description: "Run zeta.",
              expose: "eager",
              input: Schema.Struct({ id: Schema.String }),
              output: Schema.Struct({}),
            }),
            audit: Action.query({
              description: "Audit zeta.",
              expose: "eager",
              input: Schema.Struct({ since: Schema.String }),
              output: Schema.Struct({}),
            }),
          },
        });
        const Alpha = Plugin.api("test/alpha", {
          actions: {
            find: Action.query({
              description: "Find alphas.",
              input: Schema.Struct({
                query: Schema.String,
                tag: Schema.optionalKey(Schema.String),
              }),
              output: Schema.Struct({}),
            }),
          },
        });
        const Hidden = Plugin.api("test/hidden", {
          actions: {
            peek: Action.query({
              description: "Only for plugins.",
              expose: "never",
              input: Schema.Struct({}),
              output: Schema.Struct({}),
            }),
          },
        });
        const provider = yield* scripted();
        yield* provider.answer(reply(text("Done.")));
        const parent = sessionId("P1");
        yield* Effect.gen(function* () {
          yield* Sessions.create({ id: parent, cwd: "/work/P1" });
          yield* Sessions.create({ id: s1, parent, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Hi"));
          yield* transcriptOnce(s1, runEnds(1));
        }).pipe(
          Effect.provide(
            probe({
              plugins: [
                provider.plugin,
                models(),
                Plugin.define(Zeta, {
                  setup: () =>
                    Effect.succeed({
                      run: { run: () => Effect.succeed({}) },
                      audit: { run: () => Effect.succeed({}) },
                    }),
                }),
                Plugin.define(Hidden, {
                  setup: () => Effect.succeed({ peek: { run: () => Effect.succeed({}) } }),
                }),
                Plugin.define(Alpha, {
                  setup: () => Effect.succeed({ find: { run: () => Effect.succeed({}) } }),
                }),
                Plugin.define(First, {
                  setup: () =>
                    Hooks.context(
                      {
                        init: (context) =>
                          Effect.sync(() => seen.push(context)).pipe(Effect.as(context)),
                        entry: (context) => Effect.succeed(context),
                      },
                      { before: "*" },
                    ),
                }),
              ],
            }),
          ),
        );
        const object = (properties: object, required: ReadonlyArray<string>) => ({
          type: "object",
          properties,
          required,
          additionalProperties: false,
        });
        expect(seen).toStrictEqual([
          {
            session: { id: s1, parent, cwd: "/work/S1" },
            system: [],
            actions: [
              {
                name: "alpha_find",
                description: "Find alphas.",
                expose: "deferred",
                input: object({ query: { type: "string" }, tag: { type: "string" } }, ["query"]),
              },
              {
                name: "zeta_audit",
                description: "Audit zeta.",
                expose: "eager",
                input: object({ since: { type: "string" } }, ["since"]),
              },
              {
                name: "zeta_run",
                description: "Run zeta.",
                expose: "eager",
                input: object({ id: { type: "string" } }, ["id"]),
              },
            ],
            messages: [],
            state: {},
          },
        ]);
      }),
  );
});

describe("the core's conversion", () => {
  it.effect(
    "turns inputs into user messages, a Reply into an assistant message and Direct results into result messages, and nothing else into a message",
    () => {
      const warnings: string[] = [];
      const collector = Logger.make<unknown, void>(({ logLevel, message }) => {
        if (logLevel === "Warn")
          warnings.push(String(Array.isArray(message) ? message[0] : message));
      });
      return Effect.gen(function* () {
        const { provider, layer } = yield* conversation([notesV1]);
        const { first, second } = yield* Effect.gen(function* () {
          const first = yield* turn(provider, "N1", "How many notes?", [
            reply(
              text("Let me check."),
              call("c1", "notes_add", { text: "buy milk" }),
              call("c2", "notes_list", {}),
              call("c3", "notes_count", {}),
              call("c4", "notes_remove", {}),
            ),
            { _tag: "Error", error: { _tag: "Transient", message: "529 Overloaded", after: 0 } },
            {
              _tag: "Reply",
              content: [text("You have 1 note.")],
              stop: "end",
              usage,
              native: { signature: "abc" },
            },
          ]);
          const second = yield* turn(provider, "N2", "And now?", [reply(text("Still 1."))]);
          return { first, second };
        }).pipe(Effect.provide(layer));
        const asked = seqOf(
          first,
          "Reply Let me check. c1:notes_add c2:notes_list c3:notes_count c4:notes_remove",
        );
        const answered = [
          result(seqOf(first, 'result c1 {"count":1}'), "c1", false, "1 notes"),
          result(seqOf(first, 'result c2 ["buy milk"]'), "c2", false, '["buy milk"]'),
          result(seqOf(first, 'result c3 {"count":1}'), "c3", false, '{"count":1}'),
          result(
            seqOf(first, "result c4 invalid: unknown action notes_remove"),
            "c4",
            true,
            "invalid: unknown action notes_remove",
          ),
        ];
        const assistant = {
          role: "assistant",
          seq: asked,
          model,
          parts: [
            text("Let me check."),
            call("c1", "notes_add", { text: "buy milk" }),
            call("c2", "notes_list", {}),
            call("c3", "notes_count", {}),
            call("c4", "notes_remove", {}),
          ],
        };
        const n1 = user(seqOf(first, "input How many notes?"), "How many notes?");
        const final = {
          role: "assistant",
          seq: seqOf(first, "Reply You have 1 note."),
          model,
          parts: [text("You have 1 note.")],
          native: { signature: "abc" },
        };
        expect(provider.received.map((context) => context.messages)).toStrictEqual([
          [n1],
          [n1, assistant, ...answered],
          [n1, assistant, ...answered],
          [n1, assistant, ...answered, final, user(seqOf(second, "input And now?"), "And now?")],
        ]);
        expect(warnings).toStrictEqual(Array(3).fill("the render of notes_count threw"));
      }).pipe(Effect.provide(Logger.layer([collector])));
    },
  );
});

const Relay = Plugin.api("test/relay", {
  actions: {
    forward: Action.command({
      description: "Forward a follow-up to this session.",
      expose: "eager",
      session: true,
      input: Schema.Struct({}),
      output: Schema.Struct({}),
    }),
  },
});

const relay = Plugin.define(Relay, {
  setup: () =>
    Effect.succeed({
      forward: {
        run: (_input, { session }) =>
          Sessions.send(session, input("N2", "Also eggs.")).pipe(Effect.orDie, Effect.as({})),
      },
    }),
});

const rolesOf = (context: Context | undefined) =>
  context?.messages.map((message) =>
    message.role === "result" ? `result ${message.call}` : `${message.role} ${message.seq}`,
  );

describe("an input that arrives during a run", () => {
  it.effect(
    "while the model generates comes after that reply and its results, by the reply's seen, and starts no second run",
    () =>
      Effect.gen(function* () {
        const { provider, layer } = yield* conversation([notesV1]);
        const asked = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        yield* provider.answer(
          Deferred.succeed(asked, undefined).pipe(
            Effect.andThen(Deferred.await(release)),
            Effect.as(reply(call("c1", "notes_add", { text: "milk" }))),
          ),
          reply(text("Added milk. Eggs next.")),
        );
        const entries = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Add milk."));
          yield* Deferred.await(asked);
          yield* Sessions.send(s1, input("N2", "Also eggs."));
          yield* Deferred.succeed(release, undefined);
          yield* transcriptOnce(s1, runEnds(1));
          yield* Effect.repeat(Effect.yieldNow, { times: 20 });
          return yield* Transcript.read(s1);
        }).pipe(Effect.provide(layer));
        expect(linesOf(entries)).toStrictEqual([
          "input Add milk.",
          "run-start",
          "input Also eggs.",
          "Reply c1:notes_add",
          'result c1 {"count":1}',
          "Reply Added milk. Eggs next.",
          "run-end Done",
        ]);
        const [n1, , n2, asking] = entries;
        expect(asking?.data).toMatchObject({ _tag: "Reply", seen: entries[1]?.seq });
        expect(rolesOf(provider.received[1])).toStrictEqual([
          `user ${n1?.seq}`,
          `assistant ${asking?.seq}`,
          "result c1",
          `user ${n2?.seq}`,
        ]);
      }),
  );

  it.effect("while the reply's calls run comes after every result of that reply", () =>
    Effect.gen(function* () {
      const { provider, layer } = yield* conversation([notesV1, relay]);
      const entries = yield* turn(provider, "N1", "Add milk, then I'll tell you more.", [
        reply(call("c1", "relay_forward", {}), call("c2", "notes_add", { text: "milk" })),
        reply(text("Added milk. Eggs next.")),
      ]).pipe(Effect.provide(layer));
      expect(linesOf(entries)).toStrictEqual([
        "input Add milk, then I'll tell you more.",
        "run-start",
        "Reply c1:relay_forward c2:notes_add",
        "input Also eggs.",
        "result c1 {}",
        'result c2 {"count":1}',
        "Reply Added milk. Eggs next.",
        "run-end Done",
      ]);
      const [n1, , asking, n2] = entries;
      expect(rolesOf(provider.received[1])).toStrictEqual([
        `user ${n1?.seq}`,
        `assistant ${asking?.seq}`,
        "result c1",
        "result c2",
        `user ${n2?.seq}`,
      ]);
    }),
  );
});

describe("a stored result's text", () => {
  it.effect(
    "is the output's JSON when the action's plugin is not On or the output no longer decodes",
    () =>
      Effect.gen(function* () {
        const database = yield* tempFile;
        const textOfC1 = (plugin: typeof notesV1 | typeof notesV2, tag: string) =>
          Effect.gen(function* () {
            const { provider, layer } = yield* conversation([plugin], database);
            yield* turn(provider, tag, "How many notes?", [
              ...(tag === "N1" ? [reply(call("c1", "notes_add", { text: "milk" }))] : []),
              reply(text("One.")),
            ]).pipe(Effect.provide(layer));
            const found = provider.received
              .at(-1)
              ?.messages.find((message) => message.role === "result" && message.call === "c1");
            return found?.parts;
          });
        expect(yield* textOfC1(notesV1, "N1")).toStrictEqual([text("1 notes")]);
        expect(yield* textOfC1(notesOff, "N2")).toStrictEqual([text('{"count":1}')]);
        expect(yield* textOfC1(notesV2, "N3")).toStrictEqual([text('{"count":1}')]);
        expect(yield* textOfC1(notesV1, "N4")).toStrictEqual([text("1 notes")]);
      }),
  );
});
