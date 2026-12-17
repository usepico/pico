import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Actions, Hooks, PluginName } from "@usepico/kernel-api";
import { InputId, LoopApi, type LoopEntry } from "@usepico/loop/api";
import { modelsPlugin } from "@usepico/models";
import { TranscriptApi } from "@usepico/transcript/api";
import { type Block, fakeAnthropic } from "../test/fake-anthropic.ts";
import {
  authFile,
  create,
  messages,
  readAll,
  rewindTo,
  S1,
  said,
  tempDir,
  text,
  untilRunEnds,
  user,
  withSession,
} from "../test/rewind.ts";

describe("the requests of a rewound session", () => {
  it.effect(
    "leave out what each rewind hid: the rewinds add up, and a rewind to an input an earlier rewind kept hides the earlier rewind's range with the rest",
    () =>
      Effect.gen(function* () {
        const { seen } = yield* withSession(({ answer, send }) =>
          Effect.gen(function* () {
            yield* create;
            yield* send(1, "A");
            yield* answer(text("a"));
            yield* untilRunEnds(S1, 1);
            const b = yield* send(2, "B");
            yield* answer(text("b"));
            yield* untilRunEnds(S1, 2);
            const c = yield* send(3, "C");
            yield* answer(text("c"));
            yield* untilRunEnds(S1, 3);
            yield* rewindTo(c);
            const d = yield* send(4, "D");
            yield* answer(text("d"));
            yield* untilRunEnds(S1, 4);
            yield* rewindTo(d);
            yield* send(5, "E");
            yield* answer(text("e"));
            yield* untilRunEnds(S1, 5);
            yield* rewindTo(b);
            yield* send(6, "F");
            yield* answer(text("f"));
            yield* untilRunEnds(S1, 6);
          }),
        );
        expect(messages(seen).slice(3)).toStrictEqual([
          [user("A"), said("a"), user("B"), said("b"), user("D")],
          [user("A"), said("a"), user("B"), said("b"), user("E")],
          [user("A"), said("a"), user("F")],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "hold the hidden range again while pico/rewind is off, and leave it out once it is back on",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        yield* withSession(
          ({ answer, send }) =>
            Effect.gen(function* () {
              yield* create;
              yield* send(1, "A");
              yield* answer(text("a"));
              yield* untilRunEnds(S1, 1);
              const b = yield* send(2, "B");
              yield* answer(text("b"));
              yield* untilRunEnds(S1, 2);
              yield* rewindTo(b);
            }),
          {},
          root,
        );
        const off = yield* withSession(
          ({ answer, send }) =>
            Effect.gen(function* () {
              yield* send(3, "C");
              yield* answer(text("c"));
              yield* untilRunEnds(S1, 3);
            }),
          { withoutRewind: true },
          root,
        );
        const on = yield* withSession(
          ({ answer, send }) =>
            Effect.gen(function* () {
              yield* send(4, "D");
              yield* answer(text("d"));
              yield* untilRunEnds(S1, 4);
            }),
          {},
          root,
        );
        expect(messages(off.seen)).toStrictEqual([
          [user("A"), said("a"), user("B"), said("b"), user("C")],
        ]);
        expect(messages(on.seen)).toStrictEqual([
          [user("A"), said("a"), user("C"), said("c"), user("D")],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leave out every entry in the hidden range whatever its kind, so a filter handler after pico/rewind that makes inputs of another plugin's entries reads only those outside the range",
    () =>
      Effect.gen(function* () {
        const passed: Array<ReadonlyArray<LoopEntry>> = [];
        const note = (x: number) =>
          Actions.call(TranscriptApi.actions.write, {
            session: S1,
            entries: [{ kind: "acme-note", data: { x } }],
          });
        const { value, seen } = yield* withSession(
          ({ answer, send }) =>
            Effect.gen(function* () {
              yield* create;
              yield* send(1, "A");
              yield* answer(text("a"));
              yield* untilRunEnds(S1, 1);
              const b = yield* send(2, "B");
              yield* answer(text("b"));
              yield* untilRunEnds(S1, 2);
              yield* note(1);
              yield* rewindTo(b);
              yield* note(2);
              yield* send(3, "C");
              yield* answer(text("c"));
              return yield* untilRunEnds(S1, 3);
            }),
          {
            more: () =>
              Hooks.on(
                LoopApi.hooks.request,
                (request) =>
                  Effect.sync(() => {
                    passed.push(request.entries);
                    return {
                      ...request,
                      entries: request.entries.map((entry): LoopEntry =>
                        entry.kind === "acme-note"
                          ? {
                              seq: entry.seq,
                              kind: "input",
                              key: InputId.make("01KDVDNB2B3W6KX8M3RXZ0Q4QZ"),
                              data: {
                                from: PluginName.make("test/ui"),
                                text: `NOTE ${JSON.stringify(entry.data)}`,
                              },
                            }
                          : entry,
                      ),
                    };
                  }),
                { stage: "filter" },
              ),
          },
        );
        const notes = value.filter(({ kind }) => kind === "acme-note");
        expect(notes.map(({ data }) => data)).toStrictEqual([{ x: 1 }, { x: 2 }]);
        expect(passed.at(-1)?.map(({ kind }) => kind)).toStrictEqual([
          "model",
          "input",
          "run-start",
          "model-result",
          "run-end",
          "rewind",
          "acme-note",
          "input",
          "run-start",
        ]);
        expect(passed.at(-1)?.[6]).toStrictEqual({
          seq: notes[1]?.seq,
          kind: "acme-note",
          key: null,
          data: { x: 2 },
        });
        expect(messages(seen).at(-1)).toStrictEqual([
          user("A"),
          said("a"),
          user('NOTE {"x":2}'),
          user("C"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("offer the model no tool of pico/rewind", () =>
    Effect.gen(function* () {
      const script = ({ answer, send }: Parameters<Parameters<typeof withSession>[0]>[0]) =>
        Effect.gen(function* () {
          yield* create;
          yield* send(1, "A");
          yield* answer(text("a"));
          yield* untilRunEnds(S1, 1);
        });
      const on = yield* withSession(script);
      const off = yield* withSession(script, { withoutRewind: true });
      expect(on.seen.map(({ tools }) => tools)).toStrictEqual([[]]);
      expect(off.seen.map(({ tools }) => tools)).toStrictEqual([[]]);
    }).pipe(Effect.scoped),
  );
});

const Body = Schema.Struct({
  messages: Schema.Array(
    Schema.Struct({
      role: Schema.String,
      content: Schema.Array(
        Schema.Struct({
          type: Schema.String,
          text: Schema.optionalKey(Schema.String),
          id: Schema.optionalKey(Schema.String),
          tool_use_id: Schema.optionalKey(Schema.String),
        }),
      ),
    }),
  ),
});

// Each content block of an Anthropic request body in order, as its message's role, its type, and
// its text, tool_use id or tool_use_id.
const blocksOf = (body: unknown) =>
  Schema.decodeUnknownSync(Body)(body).messages.flatMap(({ role, content }) =>
    content.map((block) => `${role} ${block.type} ${block.text ?? block.id ?? block.tool_use_id}`),
  );

describe("a rewind to an input sent while a run waited on a tool call", () => {
  it.effect(
    "leaves out the input and every entry the run wrote after it, and the model reads a result for each of its tool calls",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const said = (words: string): Block => ({ type: "text", text: words });
        const fake = fakeAnthropic([
          [said("looking"), { type: "call", id: "c1", name: "lpstat", input: {} }],
          [said("b")],
          [said("c")],
        ]);
        const { value } = yield* withSession(
          ({ held, send }) =>
            Effect.gen(function* () {
              yield* create;
              yield* send(1, "A");
              const finish = yield* held("c1");
              const b = yield* send(2, "B");
              yield* finish("idle");
              yield* untilRunEnds(S1, 1);
              const rewound = yield* rewindTo(b);
              yield* send(3, "C");
              yield* untilRunEnds(S1, 2);
              return { rewound, entries: yield* readAll(S1) };
            }),
          {
            held: ["c1"],
            models: {
              definition: modelsPlugin({ fetch: fake.fetch }),
              settings: { authFile: yield* authFile(dir) },
            },
          },
          dir,
        );
        expect(value.rewound._tag).toBe("Rewound");
        expect(value.entries.map(({ kind }) => kind)).toStrictEqual([
          "model",
          "input",
          "run-start",
          "model-result",
          "input",
          "tool-result",
          "model-result",
          "run-end",
          "rewind",
          "input",
          "run-start",
          "model-result",
          "run-end",
        ]);
        expect(fake.bodies).toHaveLength(3);
        expect(blocksOf(fake.bodies[2])).toStrictEqual([
          "user text A",
          "assistant text looking",
          "assistant tool_use c1",
          "user tool_result c1",
          "user text C",
        ]);
      }).pipe(Effect.scoped),
  );
});
