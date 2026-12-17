import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions, Hooks, PluginName } from "@usepico/kernel-api";
import { InputId, LoopApi, type LoopEntry } from "@usepico/loop/api";
import { ToolCallId, ToolName } from "@usepico/models/api";
import { Seq } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  dataDir,
  fable,
  I1,
  I2,
  nextRequest,
  readAll,
  reply,
  replyWith,
  runEnds,
  S1,
  scriptedModels,
  text,
  until,
  user,
} from "../test/loop.ts";

const { create, send } = LoopApi.actions;
const request = LoopApi.hooks.request;
type Request = typeof request.value.Type;

const notice = InputId.make("01KDVDNC7Q2YJ4TW0N8X9PRB5M");

const appendingNotice = () =>
  Hooks.on(
    request,
    (value) =>
      Effect.succeed({
        ...value,
        entries: [
          ...value.entries,
          {
            seq: Seq.make((value.entries.at(-1)?.seq ?? -1) + 1),
            kind: "input",
            key: notice,
            data: { from: PluginName.make("test/x"), notice: true, text: "INDEX" },
          } satisfies LoopEntry,
        ],
      }),
    { stage: "extend" },
  );

const lpstat = {
  type: "call",
  id: ToolCallId.make("c1"),
  name: ToolName.make("lpstat"),
  input: {},
} as const;

const assistant = (said: string) => ({
  role: "assistant",
  model: fable,
  parts: [{ type: "text", text: said }],
});

describe("the request hook's entries", () => {
  it.effect(
    "are the session's loop entries in the transcript, in seq order, and the value has no messages",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const values: Array<Request> = [];
        const transcriptAtRequest = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "hi" });
            const pending = yield* nextRequest(models);
            const entries = yield* readAll(S1);
            yield* reply(pending, text("你好"));
            yield* until(S1, runEnds(1));
            return entries;
          }),
          () =>
            Hooks.on(request, (value) => Effect.sync(() => (values.push(value), value)), {
              stage: "extend",
            }),
        );
        expect(values).toHaveLength(1);
        expect(Object.keys(values[0] ?? {}).toSorted()).toStrictEqual([
          "cwd",
          "entries",
          "model",
          "session",
          "system",
          "tools",
        ]);
        expect(values[0]?.entries.map(({ seq, kind }) => ({ seq, kind }))).toStrictEqual(
          transcriptAtRequest.map(({ seq, kind }) => ({ seq, kind })),
        );
        expect(transcriptAtRequest.map(({ kind }) => kind)).toStrictEqual([
          "model",
          "input",
          "run-start",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("that a handler drops never reach the model", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(send, { session: S1, id: I1, text: "U1" });
          yield* answer(models, text("R1"));
          yield* until(S1, runEnds(1));
          yield* Actions.call(send, { session: S1, id: I2, text: "U2" });
          yield* answer(models, text("R2"));
          yield* until(S1, runEnds(2));
        }),
        () =>
          Hooks.on(
            request,
            (value) =>
              Effect.succeed({
                ...value,
                entries: value.entries.filter(({ kind }) => kind === "input"),
              }),
            { stage: "extend" },
          ),
      );
      expect(models.seen.map(({ messages }) => messages)).toStrictEqual([
        [user("U1")],
        [user("U1"), user("U2")],
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "that a handler appends reach the model in that request only, and the loop never writes them",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const entries = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "hi" });
            yield* answer(models, replyWith([lpstat]));
            yield* answer(models, text("你好"));
            return yield* until(S1, runEnds(1));
          }),
          () =>
            Effect.andThen(
              appendingNotice(),
              Hooks.on(
                LoopApi.hooks["tool-call"],
                (value) => Effect.succeed({ ...value, result: { failed: false, text: "hp idle" } }),
                { stage: "extend" },
              ),
            ),
        );
        expect(models.seen.map(({ messages }) => messages)).toStrictEqual([
          [user("hi"), user("[from test/x]\nINDEX")],
          [
            user("hi"),
            { role: "assistant", model: fable, parts: [lpstat] },
            {
              role: "result",
              call: "c1",
              failed: false,
              parts: [{ type: "text", text: "hp idle" }],
            },
            user("[from test/x]\nINDEX"),
          ],
        ]);
        expect(entries.map(({ kind }) => kind)).toStrictEqual([
          "model",
          "input",
          "run-start",
          "model-result",
          "tool-result",
          "model-result",
          "run-end",
        ]);
        expect(entries.filter(({ key }) => key === notice)).toStrictEqual([]);
        expect(entries.map(({ data }) => data)).not.toContainEqual(
          expect.objectContaining({ text: "INDEX" }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "that a handler appends leave seen to the transcript, so an input that takes an appended seq gets its own request",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const { lastBeforeRequest, entries } = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "hi" });
            const first = yield* nextRequest(models);
            const lastBeforeRequest = (yield* readAll(S1)).at(-1)?.seq;
            const sent = yield* Actions.call(send, { session: S1, id: I2, text: "U2" });
            expect(sent).toStrictEqual({ _tag: "Sent", seq: (lastBeforeRequest ?? 0) + 1 });
            yield* reply(first, text("你好"));
            yield* answer(models, text("收到 U2"));
            return { lastBeforeRequest, entries: yield* until(S1, runEnds(1)) };
          }),
          appendingNotice,
        );
        const [firstResult] = entries.filter(({ kind }) => kind === "model-result");
        expect(firstResult?.data).toMatchObject({ seen: lastBeforeRequest });
        expect(models.seen.map(({ messages }) => messages)).toStrictEqual([
          [user("hi"), user("[from test/x]\nINDEX")],
          [user("hi"), assistant("你好"), user("U2"), user("[from test/x]\nINDEX")],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "that are not loop entries skip the handler that returned them, and the request goes on without them",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "hi" });
            yield* answer(models, text("你好"));
            yield* until(S1, runEnds(1));
          }),
          () =>
            Effect.andThen(
              appendingNotice(),
              Hooks.on(
                request,
                (value) =>
                  Effect.succeed({
                    ...value,
                    entries: [
                      ...value.entries,
                      {
                        seq: Seq.make((value.entries.at(-1)?.seq ?? -1) + 1),
                        kind: "input",
                        key: InputId.make("not-a-ulid", { disableChecks: true }),
                        data: { from: PluginName.make("test/y"), notice: true, text: "BAD" },
                      } satisfies LoopEntry,
                    ],
                  }),
                { stage: "extend" },
              ),
            ),
        );
        expect(models.seen.map(({ messages }) => messages)).toStrictEqual([
          [user("hi"), user("[from test/x]\nINDEX")],
        ]);
      }).pipe(Effect.scoped),
  );

  it("are described as chosen by init handlers and kept by handlers that pick other kinds", () => {
    expect(request.description).toContain(
      "Init handlers decide which entries the request starts from, as pico/rewind does when it hides rewound entries.",
    );
    expect(request.description).toContain(
      "An init or filter handler that picks entries by kind keeps the entries of kinds it does not know, which other handlers may read.",
    );
  });
});

describe("the request hook's system parts", () => {
  it.effect(
    "reach the model as their texts, by ascending priority, and parts of equal priority in the order handlers appended them",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "hi" });
            yield* answer(models, text("你好"));
            yield* until(S1, runEnds(1));
          }),
          () =>
            Hooks.on(
              request,
              (value) =>
                Effect.succeed({
                  ...value,
                  system: [
                    ...value.system,
                    { priority: 300, text: "x" },
                    { priority: 100, text: "y" },
                    { priority: 300, text: "z" },
                  ],
                }),
              { stage: "extend" },
            ),
        );
        expect(models.seen.map(({ system }) => system)).toStrictEqual([["y", "x", "z"]]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "with a priority that is not a finite number skip the handler that returned them, while negative and fractional priorities sort like any other",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "hi" });
            yield* answer(models, text("你好"));
            yield* until(S1, runEnds(1));
          }),
          () =>
            Effect.andThen(
              Hooks.on(
                request,
                (value) =>
                  Effect.succeed({
                    ...value,
                    system: [
                      ...value.system,
                      { priority: 0.5, text: "half" },
                      { priority: -1, text: "negative" },
                    ],
                  }),
                { stage: "extend" },
              ),
              Hooks.on(
                request,
                (value) =>
                  Effect.succeed({
                    ...value,
                    system: [
                      ...value.system,
                      { priority: 100, text: "kept out" },
                      { priority: Number.POSITIVE_INFINITY, text: "last" },
                    ],
                  }),
                { stage: "extend" },
              ),
            ),
        );
        expect(models.seen.map(({ system }) => system)).toStrictEqual([["negative", "half"]]);
      }).pipe(Effect.scoped),
  );
});
