import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { describe, expect, it } from "vitest";
import {
  Action,
  Actions,
  Delegate,
  Hook,
  Hooks,
  InputConflict,
  InputId,
  NotDescendant,
  ParentNotFound,
  Plugin,
  PluginData,
  Seq,
  SessionExists,
  SessionId,
  SessionNotFound,
  Sessions,
  Transcript,
} from "@pico/plugin-api";

const Notes = Plugin.api("pico/notes", {
  actions: {
    count: Action.query({
      description: "Count the notes.",
      session: true,
      output: Schema.Struct({ count: Schema.Int }),
    }),
  },
  hooks: { title: Hook.define(Schema.String) },
});

const s1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
const missing = SessionId.make("01KDVDNAZWHS58S64A47AQ8QV6");
const child = SessionId.make("01KDVDNAZYGZ3WVVJMK53RBY7R");

const core = Layer.mergeAll(
  Layer.succeed(Sessions, {
    create: ({ id, parent }) => {
      if (id === s1) return Effect.fail(new SessionExists({ session: id }));
      if (parent !== undefined && parent !== s1)
        return Effect.fail(new ParentNotFound({ session: id, parent }));
      return Effect.void;
    },
    send: (session) =>
      session === s1
        ? Effect.succeed(Seq.make(1018))
        : Effect.fail(new SessionNotFound({ session })),
    interrupt: () => Effect.void,
    delete: () => Effect.void,
    exists: (session) => Effect.succeed(session === s1),
    cached: Effect.succeed([{ id: s1, lastUsed: 1767225600000 }]),
    evict: () => Effect.void,
  }),
  Layer.succeed(Transcript, {
    read: () => Effect.succeed([]),
    tail: (after, options) =>
      Stream.make({
        seq: Seq.make(after + 1),
        session: options?.session ?? s1,
        at: 1767225600000,
        kind: "run-start",
        data: {},
      }),
  }),
  Layer.succeed(Actions, {
    call: (action, _input, ..._options) =>
      Schema.decodeEffect(action.output)({ count: 3 }).pipe(Effect.orDie),
    find: (action) =>
      Effect.succeedSome((_input, ..._options) =>
        Schema.decodeEffect(action.output)({ count: 4 }).pipe(Effect.orDie),
      ),
  }),
  Layer.succeed(Delegate, {
    call: (action) =>
      Effect.succeed({ outcome: { _tag: "Success", output: null }, text: `ran ${action}` }),
  }),
  Layer.succeed(PluginData, { dir: "/data/notes" }),
  Layer.succeed(Hooks, {
    context: () => Effect.void,
    actionCall: { on: () => Effect.void },
    run: (hook, value) =>
      Schema.decodeEffect(hook.schema)(`${hook.name}: ${String(value)}`).pipe(Effect.orDie),
    on: () => Effect.void,
  }),
);

describe("services", () => {
  it("answer through the implementations the core provides", () =>
    Effect.gen(function* () {
      expect(
        yield* Sessions.send(s1, { id: InputId.make("01KDVDNAZT5A3CSKN9TJ5H6DKD"), text: "Hi" }),
      ).toBe(1018);
      expect(
        yield* Effect.flip(
          Sessions.create({ id: s1, cwd: "~/.pico/work/01KDVDNA006WS0A7AS7VS1T4TR" }),
        ),
      ).toStrictEqual(new SessionExists({ session: s1 }));
      expect(
        yield* Effect.flip(
          Sessions.create({
            id: child,
            parent: missing,
            cwd: "~/.pico/work/01KDVDNAZYGZ3WVVJMK53RBY7R",
          }),
        ),
      ).toStrictEqual(new ParentNotFound({ session: child, parent: missing }));
      expect(
        yield* Effect.flip(
          Sessions.send(missing, { id: InputId.make("01KDVDNAZX8DQ7N17QADFVZ2F7"), text: "Hi" }),
        ),
      ).toStrictEqual(new SessionNotFound({ session: missing }));
      expect(yield* Sessions.exists(s1)).toBe(true);
      expect(yield* Sessions.cached()).toStrictEqual([{ id: s1, lastUsed: 1767225600000 }]);
      expect(yield* Transcript.read(s1)).toStrictEqual([]);
      expect(
        yield* Stream.runCollect(Transcript.tail(Seq.make(1017), { session: child })),
      ).toStrictEqual([
        { seq: 1018, session: child, at: 1767225600000, kind: "run-start", data: {} },
      ]);
      expect(yield* Actions.call(Notes.actions.count, {}, { session: s1 })).toStrictEqual({
        count: 3,
      });
      const found = yield* Actions.find(Notes.actions.count);
      expect(
        Option.isSome(found) ? yield* found.value({}, { session: s1 }) : undefined,
      ).toStrictEqual({ count: 4 });
      expect((yield* Delegate.call("bash", { command: "ls" })).text).toBe("ran bash");
      expect(yield* PluginData.dir).toBe("/data/notes");
      expect(yield* Hooks.run(Notes.hooks.title, "Groceries")).toBe("notes.title: Groceries");
    }).pipe(Effect.provide(core), Effect.runSync));
});

const notUlidFields: ReadonlyArray<
  readonly [string, (input: unknown) => Result.Result<unknown, unknown>, unknown]
> = [
  [
    "SessionExists.session",
    Schema.decodeUnknownResult(SessionExists),
    { _tag: "SessionExists", session: "S1" },
  ],
  [
    "ParentNotFound.session",
    Schema.decodeUnknownResult(ParentNotFound),
    { _tag: "ParentNotFound", session: "S1", parent: missing },
  ],
  [
    "ParentNotFound.parent",
    Schema.decodeUnknownResult(ParentNotFound),
    { _tag: "ParentNotFound", session: child, parent: "S1" },
  ],
  [
    "InputConflict.session",
    Schema.decodeUnknownResult(InputConflict),
    { _tag: "InputConflict", session: "S1", input: "01KDVDNAZT5A3CSKN9TJ5H6DKD" },
  ],
  [
    "InputConflict.input",
    Schema.decodeUnknownResult(InputConflict),
    { _tag: "InputConflict", session: s1, input: "N1" },
  ],
  [
    "NotDescendant.session",
    Schema.decodeUnknownResult(NotDescendant),
    { _tag: "NotDescendant", session: "S1", caller: s1 },
  ],
  [
    "NotDescendant.caller",
    Schema.decodeUnknownResult(NotDescendant),
    { _tag: "NotDescendant", session: child, caller: "S1" },
  ],
  [
    "SessionNotFound.session",
    Schema.decodeUnknownResult(SessionNotFound),
    { _tag: "SessionNotFound", session: "S1" },
  ],
];

describe("Sessions errors", () => {
  it("decode with session ids", () => {
    expect(Schema.decodeSync(SessionExists)({ _tag: "SessionExists", session: s1 })).toStrictEqual(
      new SessionExists({ session: s1 }),
    );
    expect(
      Schema.decodeSync(ParentNotFound)({
        _tag: "ParentNotFound",
        session: child,
        parent: missing,
      }),
    ).toStrictEqual(new ParentNotFound({ session: child, parent: missing }));
    expect(
      Schema.decodeSync(SessionNotFound)({ _tag: "SessionNotFound", session: missing }),
    ).toStrictEqual(new SessionNotFound({ session: missing }));
    expect(
      Schema.decodeSync(NotDescendant)({ _tag: "NotDescendant", session: s1, caller: child }),
    ).toStrictEqual(new NotDescendant({ session: s1, caller: child }));
    const input = InputId.make("01KDVDNAZT5A3CSKN9TJ5H6DKD");
    expect(
      Schema.decodeSync(InputConflict)({ _tag: "InputConflict", session: s1, input }),
    ).toStrictEqual(new InputConflict({ session: s1, input }));
  });

  it.each(notUlidFields)("reject %s that is not a ULID", (_field, decode, encoded) => {
    expect(Result.isFailure(decode(encoded))).toBe(true);
  });
});
