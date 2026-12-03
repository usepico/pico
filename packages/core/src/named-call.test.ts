import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import {
  Action,
  ActionFailed,
  type CallPart,
  Decision,
  type Entry,
  Plugin,
} from "@pico/plugin-api";
import { firstRun } from "../test/conversation.ts";
import { handlers } from "../test/plugins.ts";
import { probe } from "../test/probe.ts";
import { type Answer, script } from "../test/script.ts";
import { call, models, reply, scripted, text } from "../test/scripted.ts";

const Notes = Plugin.api("test/notes", {
  actions: {
    add: Action.command({
      description: "Add a note.",
      expose: "eager",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({ count: Schema.Int }),
    }),
    list: Action.query({
      description: "List the notes.",
      expose: "deferred",
      input: Schema.Struct({}),
      output: Schema.Array(Schema.String),
    }),
    clear: Action.command({
      description: "Clear the notebook.",
      expose: "eager",
      input: Schema.Struct({}),
      output: Schema.Struct({}),
    }),
    fail: Action.command({
      description: "Add a note to a full notebook.",
      expose: "eager",
      input: Schema.Struct({}),
      output: Schema.Struct({}),
    }),
  },
});

const notes = Plugin.define(Notes, {
  setup: () =>
    Effect.succeed({
      add: { run: () => Effect.succeed({ count: 1 }), render: ({ count }) => `${count} notes` },
      list: { run: () => Effect.succeed(["Buy toner."]) },
      clear: { run: () => Effect.succeed({}) },
      fail: { run: () => Effect.fail(ActionFailed.failed("the notebook is full")) },
    }),
});

const lock = handlers(Plugin.api("test/lock", {}), [
  {
    rule: { _tag: "Eq", target: "/action", is: "notes_clear" },
    handler: () => Effect.succeed(Decision.block("The notebook is locked.")),
  },
]);

const resultOf = (entries: ReadonlyArray<Entry>) =>
  entries.flatMap((entry) => (entry.kind === "action-result" ? [entry.data] : []));

const run = (first: CallPart) =>
  Effect.gen(function* () {
    const heard = yield* Ref.make<ReadonlyArray<Answer>>([]);
    const provider = yield* scripted();
    yield* provider.answer(reply(first), reply(text("Done.")));
    const plugins = [provider.plugin, models(), notes, lock, script((all) => Ref.set(heard, all))];
    const entries = yield* firstRun.pipe(Effect.provide(probe({ plugins })));
    const shown = provider.received[1]?.messages.at(-1);
    return {
      results: resultOf(entries),
      shown: shown?.role === "result" ? shown.parts : undefined,
      heard: yield* Ref.get(heard),
    };
  });

describe("a call the model names", () => {
  it.effect.each([
    {
      kind: "an eager action that succeeds",
      action: "notes_add",
      input: { text: "Hi" },
      is: "Success",
    },
    { kind: "a deferred action that succeeds", action: "notes_list", input: {}, is: "Success" },
    { kind: "an unknown name", action: "notes/add", input: {}, is: "invalid" },
    { kind: "a wrong input", action: "notes_add", input: { text: 7 }, is: "invalid" },
    { kind: "an action.call Block", action: "notes_clear", input: {}, is: "denied" },
    { kind: "a handler failure", action: "notes_fail", input: {}, is: "failed" },
  ])("gives the same outcome and text from code as a tool call: $kind", ({ action, input, is }) =>
    Effect.gen(function* () {
      const direct = yield* run(call("c1", action, input));
      const fromCode = yield* run(call("c1", "script_run", { steps: [{ action, input }] }));
      const [asTool] = direct.results;
      const [nested, outer] = fromCode.results;
      expect(asTool?._tag).toBe("Direct");
      expect(nested?._tag).toBe("Nested");
      expect(outer?._tag).toBe("Direct");
      const outcome = asTool?.outcome;
      expect(outcome?._tag === "Success" ? outcome._tag : outcome?.code).toBe(is);
      expect(nested?.outcome).toStrictEqual(outcome);
      expect(fromCode.heard.map((answer) => [{ type: "text", text: answer.text }])).toStrictEqual([
        direct.shown,
      ]);
    }),
  );
});
