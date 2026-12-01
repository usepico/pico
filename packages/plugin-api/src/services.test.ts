import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import {
  Action,
  Actions,
  Delegate,
  Hook,
  Hooks,
  InputId,
  Keys,
  Plugin,
  PluginData,
  Seq,
  SessionId,
  Sessions,
  Transcript,
} from "@pico/plugin-api";

const Notes = Plugin.api("pico/notes", {
  actions: {
    count: Action.query({
      description: "Count the notes.",
      session: true,
      input: Schema.Struct({}),
      output: Schema.Struct({ count: Schema.Int }),
    }),
  },
  hooks: { title: Hook.define(Schema.String) },
});

const s1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");

const core = Layer.mergeAll(
  Layer.succeed(Sessions, {
    create: () => Effect.void,
    send: () => Effect.succeed(Seq.make(1018)),
    interrupt: () => Effect.void,
    delete: () => Effect.void,
    exists: (session) => Effect.succeed(session === s1),
    cached: Effect.succeed([{ id: s1, lastUsed: 1767225600000 }]),
    evict: () => Effect.void,
  }),
  Layer.succeed(Transcript, { read: () => Effect.succeed([]), follow: () => Effect.void }),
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
  Layer.succeed(Keys, { changed: () => Effect.void }),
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
      expect(yield* Sessions.exists(s1)).toBe(true);
      expect(yield* Sessions.cached()).toStrictEqual([{ id: s1, lastUsed: 1767225600000 }]);
      expect(yield* Transcript.read(s1)).toStrictEqual([]);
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
