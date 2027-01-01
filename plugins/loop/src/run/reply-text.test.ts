import { describe, expect, it } from "@effect/vitest";
import { inspect } from "node:util";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";
import { ActionName, Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi, type ReplyEmbed } from "@usepico/loop/api";
import { type Reply, ToolCallId, ToolName } from "@usepico/models/api";
import {
  answer,
  asUi,
  fable,
  I2,
  readAll,
  replyWith,
  runEnds,
  S1,
  scriptedModels,
  settle,
  shown,
  started,
  text,
  until,
  user,
} from "../../test/loop.ts";

const { interrupt, send } = LoopApi.actions;
const replyHook = LoopApi.hooks.reply;
type Value = typeof replyHook.value.Type;
type Content = Reply["content"];

const onReply =
  (
    handler: (value: Value) => Effect.Effect<Value, unknown>,
    stage: "init" | "extend" | "filter" = "init",
  ) =>
  () =>
    Hooks.on(replyHook, handler, { stage });

const embedAt = (path: string): ReplyEmbed => ({
  path,
  type: ActionName.make("acme/shot-ui/shot"),
  data: { hash: "a", width: 40, height: 20 },
});

const thought: Content[number] = { type: "thinking", text: "The tide table says high." };
const print: Content[number] = {
  type: "call",
  id: ToolCallId.make("call_1"),
  name: ToolName.make("print"),
  input: { copies: 2 },
};
const said = (words: string): Content[number] => ({ type: "text", text: words });

const assistant = (parts: Content) => ({ role: "assistant", model: fable, parts });

const warningsInto = (lines: Array<string>) =>
  Logger.layer([
    Logger.make<unknown, void>(({ logLevel, message }) => {
      if (logLevel === "Warn") lines.push(String(message));
    }),
  ]);

const results = (entries: Parameters<typeof shown>[0]) =>
  shown(entries).flatMap(({ kind, data }) => (kind === "model-result" ? [data] : []));

const printing = (calls: Array<unknown>) => () =>
  Hooks.on(
    LoopApi.hooks["tool-call"],
    (value) =>
      Effect.sync(() => {
        calls.push(value.call.input);
        return { ...value, result: { failed: false, text: "printed" } };
      }),
    { stage: "extend" },
  );

describe("a reply handler that changes the text", () => {
  it.effect(
    "gets the changed text stored, shown to a client that follows the session, and sent in the next request",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, text("The tide is hihg."));
            yield* until(S1, runEnds(1));
            yield* Actions.call(send, { session: S1, id: I2, text: "thanks" });
            const next = yield* Queue.take(models.requests);
            return { next: next.input.messages, entries: yield* readAll(S1) };
          }),
          {
            more: onReply((value) =>
              Effect.succeed({ ...value, content: [said("The tide is high.")] }),
            ),
          },
        );
        expect(results(seen.entries)).toStrictEqual([
          { ...text("The tide is high."), seen: seen.entries[2]?.seq, startedAt: 0 },
        ]);
        expect(inspect(seen.entries, { depth: null })).not.toContain("hihg");
        expect(seen.next).toStrictEqual([
          user("打印机打印不了"),
          assistant([said("The tide is high.")]),
          user("thanks"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves the thinking and the call as the model wrote them, and the tool runs once with its own input",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const calls: Array<unknown> = [];
        const entries = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, replyWith([thought, said("The tide is hihg."), print]));
            yield* answer(models, text("ok"));
            return yield* until(S1, runEnds(1));
          }),
          {
            more: () =>
              Effect.andThen(
                onReply((value) =>
                  Effect.succeed({
                    ...value,
                    content: [thought, said("The tide is high."), print],
                  }),
                )(),
                printing(calls)(),
              ),
          },
        );
        expect(results(entries)[0]).toMatchObject({
          content: [thought, said("The tide is high."), print],
        });
        expect(calls).toStrictEqual([{ copies: 2 }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the model's own content, logs one warning without the reply's words, keeps the embeds and goes on when the answer also changes what is not text: its length, a call's input, a call dropped or added, thinking, or the order",
    () =>
      Effect.forEach(
        [
          [],
          [thought, said("The tide is high."), { ...print, input: { copies: 9 } }],
          [thought, said("The tide is high.")],
          [thought, said("The tide is high."), print, { ...print, id: ToolCallId.make("call_2") }],
          [{ ...thought, text: "Other" }, said("The tide is high."), print],
          [said("The tide is high."), thought, print],
          [thought, said("The tide is high."), said("More."), print],
        ] satisfies ReadonlyArray<Content>,
        (answered) =>
          Effect.gen(function* () {
            const models = yield* scriptedModels;
            const calls: Array<unknown> = [];
            const warnings: Array<string> = [];
            const output = replyWith([thought, said("The tide is hihg."), print]);
            const entries = yield* asUi(
              models,
              Effect.gen(function* () {
                yield* started;
                yield* answer(models, output);
                yield* answer(models, text("ok"));
                return yield* until(S1, runEnds(1));
              }),
              {
                more: () =>
                  Effect.andThen(
                    onReply(
                      (value) =>
                        Effect.succeed(
                          value.content.length === 1
                            ? value
                            : { ...value, content: answered, embeds: [embedAt("/tmp/a.png")] },
                        ),
                      "extend",
                    )(),
                    printing(calls)(),
                  ),
              },
            ).pipe(Effect.provide(warningsInto(warnings)));
            expect(results(entries)[0]).toStrictEqual({
              ...output,
              seen: entries[2]?.seq,
              startedAt: 0,
              embeds: [embedAt("/tmp/a.png")],
            });
            expect(warnings).toHaveLength(1);
            expect(warnings[0]).not.toMatch(/hihg|tide|copies/);
            expect(calls).toStrictEqual([{ copies: 2 }]);
            expect(entries.at(-1)?.data).toStrictEqual({ _tag: "Done" });
          }).pipe(Effect.scoped),
        { discard: true },
      ),
  );

  it.effect(
    "keeps the changed text when a handler rebuilds the call with its input keys in another order",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const warnings: Array<string> = [];
        const two = { ...print, input: { copies: 2, color: "red" } };
        const entries = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, replyWith([said("The tide is hihg."), two]));
            yield* answer(models, text("ok"));
            return yield* until(S1, runEnds(1));
          }),
          {
            more: () =>
              Effect.andThen(
                onReply((value) =>
                  Effect.succeed(
                    value.content.length === 1
                      ? value
                      : {
                          ...value,
                          content: [
                            said("The tide is high."),
                            { ...two, input: { color: "red", copies: 2 } },
                          ],
                        },
                  ),
                )(),
                printing([])(),
              ),
          },
        ).pipe(Effect.provide(warningsInto(warnings)));
        expect(results(entries)[0]).toMatchObject({ content: [said("The tide is high."), two] });
        expect(warnings).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the call as the model wrote it when a handler changes its input in place", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const calls: Array<unknown> = [];
      const entries = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* started;
          yield* answer(models, replyWith([said("The tide is hihg."), print]));
          yield* answer(models, text("ok"));
          return yield* until(S1, runEnds(1));
        }),
        {
          more: () =>
            Effect.andThen(
              onReply((value) =>
                Effect.sync(() => {
                  if (value.content.length === 1) return value;
                  for (const part of value.content)
                    if (part.type === "call") (part.input as { copies: number }).copies = 9;
                  return { ...value, content: [said("The tide is high."), print] };
                }),
              )(),
              printing(calls)(),
            ),
        },
      );
      expect(results(entries)[0]).toMatchObject({ content: [said("The tide is high."), print] });
      expect(calls).toStrictEqual([{ copies: 2 }]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the text of an earlier handler and the embed of a later one, which reads the changed text",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const later: Array<Value> = [];
        const entries = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, text("![a](/tmp/a.png)"));
            return yield* until(S1, runEnds(1));
          }),
          {
            more: () =>
              Effect.andThen(
                onReply((value) =>
                  Effect.succeed({ ...value, content: [said("![b](/tmp/b.png)")] }),
                )(),
                onReply(
                  (value) =>
                    Effect.sync(() => {
                      later.push(value);
                      return { ...value, embeds: [embedAt("/tmp/b.png")] };
                    }),
                  "extend",
                )(),
              ),
          },
        );
        expect(later.map(({ content }) => content)).toStrictEqual([[said("![b](/tmp/b.png)")]]);
        expect(results(entries)).toStrictEqual([
          {
            ...text("![b](/tmp/b.png)"),
            seen: entries[2]?.seq,
            startedAt: 0,
            embeds: [embedAt("/tmp/b.png")],
          },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("gets the model's own text stored when it fails after changing it", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const entries = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* started;
          yield* answer(models, text("The tide is hihg."));
          return yield* until(S1, runEnds(1));
        }),
        {
          more: onReply((value) => {
            const changed = { ...value, content: [said("The tide is high.")] };
            return changed.content.length > 0 ? Effect.fail("disk full") : Effect.succeed(changed);
          }),
        },
      );
      expect(results(entries)).toStrictEqual([
        { ...text("The tide is hihg."), seen: entries[2]?.seq, startedAt: 0 },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("gets the model's own text stored when it runs past its 10 seconds", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const entries = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* started;
          yield* answer(models, text("The tide is hihg."));
          yield* settle;
          yield* TestClock.adjust("10 seconds");
          return yield* until(S1, runEnds(1));
        }),
        {
          more: onReply((value) =>
            Effect.as(Effect.never, { ...value, content: [said("The tide is high.")] }),
          ),
        },
      );
      expect(results(entries)).toStrictEqual([
        { ...text("The tide is hihg."), seen: entries[2]?.seq, startedAt: 0 },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "stores the reply as the model wrote it, once, when an interrupt comes while the handler holds it",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const reached = yield* Deferred.make<void>();
        const entries = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, text("The tide is hihg."));
            yield* Deferred.await(reached);
            yield* Actions.call(interrupt, { session: S1 });
            yield* settle;
            return yield* readAll(S1);
          }),
          {
            more: onReply((value) =>
              Effect.andThen(Deferred.succeed(reached, undefined), () =>
                Effect.as(Effect.never, { ...value, content: [said("The tide is high.")] }),
              ),
            ),
          },
        );
        expect(results(entries)).toStrictEqual([
          { ...text("The tide is hihg."), seen: entries[2]?.seq, startedAt: 0 },
        ]);
        expect(entries.at(-1)?.data).toStrictEqual({ _tag: "Interrupted" });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stores a reply no handler changed byte for byte, its native included, even when a handler returns it rebuilt",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const output = replyWith([thought, said("The tide is high."), print], {
          signature: "abc",
          blocks: [1, 2],
        });
        const entries = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, output);
            yield* answer(models, text("ok"));
            return yield* until(S1, runEnds(1));
          }),
          {
            more: () =>
              Effect.andThen(
                onReply((value) => Effect.succeed({ ...value, content: [...value.content] }))(),
                printing([])(),
              ),
          },
        );
        const stored = { ...output, seen: entries[2]?.seq, startedAt: 0 };
        expect(shown(entries)[3]?.data).toStrictEqual(stored);
        expect(Object.keys(shown(entries)[3]?.data ?? {})).toStrictEqual(Object.keys(stored));
      }).pipe(Effect.scoped),
  );
});
