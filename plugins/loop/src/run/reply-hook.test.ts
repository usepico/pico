import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";
import { ActionName, Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi, type ReplyEmbed } from "@usepico/loop/api";
import { type Reply, ToolCallId, ToolName } from "@usepico/models/api";
import { transcript } from "@usepico/transcript";
import {
  answer,
  asUi,
  fable,
  I2,
  nextRequest,
  readAll,
  reply,
  replyWith,
  runEnds,
  S1,
  scriptedModels,
  settle,
  shown,
  started,
  tempDir,
  text,
  transient,
  until,
  user,
} from "../../test/loop.ts";

const { archive, interrupt, send } = LoopApi.actions;
const replyHook = LoopApi.hooks.reply;
type Value = typeof replyHook.value.Type;

const onReply = (handler: (value: Value) => Effect.Effect<Value, unknown>) => () =>
  Hooks.on(replyHook, handler, { stage: "extend" });

const embedAt = (path: string, hash = "a"): ReplyEmbed => ({
  path,
  type: ActionName.make("acme/shot-ui/shot"),
  data: { hash, width: 40, height: 20 },
});
const shot = embedAt("/tmp/shot.png");
const shotText = "Here: ![shot](/tmp/shot.png) done";
const editedText = "See: ![shot](/tmp/shot.png) done";

const content = (said: string): Reply["content"] => [
  { type: "text", text: said },
  {
    type: "call",
    id: ToolCallId.make("call_1"),
    name: ToolName.make("print"),
    input: { copies: 2 },
  },
];

const assistant = (parts: Reply["content"]) => ({ role: "assistant", model: fable, parts });

const kinds = (entries: ReadonlyArray<{ readonly kind: string }>) =>
  entries.map(({ kind }) => kind);

const resultsIn = (entries: Parameters<typeof shown>[0]) =>
  shown(entries).flatMap(({ kind, data }) => (kind === "model-result" ? [data] : []));

// A reply handler that waits until the test releases it and then adds the image, and queues reached
// when it starts and interrupted when it is interrupted.
const holding = Effect.gen(function* () {
  const events = yield* Queue.unbounded<"reached" | "interrupted">();
  const release = yield* Deferred.make<void>();
  const more = onReply((value) =>
    Effect.gen(function* () {
      yield* Queue.offer(events, "reached");
      yield* Effect.onInterrupt(Deferred.await(release), () => Queue.offer(events, "interrupted"));
      return { ...value, embeds: [...value.embeds, shot] };
    }),
  );
  return { events, release, more };
});

// Starts a run whose reply is output and waits until the reply hook holds it.
const heldReply = (
  models: Effect.Success<typeof scriptedModels>,
  { events }: Effect.Success<typeof holding>,
  output: Reply,
) =>
  Effect.gen(function* () {
    yield* started;
    yield* answer(models, output);
    expect(yield* Queue.take(events)).toBe("reached");
    expect(kinds(yield* readAll(S1))).toStrictEqual(["model", "input", "run-start"]);
  });

describe("the reply hook", () => {
  it.effect(
    "gets the reply's session, cwd and content with no embeds before the reply is written; the model-result keeps the embeds the last handler returns and the text it returns, and the next request carries the text and neither the embeds nor a sign of them",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const values: Array<Value> = [];
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, text(shotText));
            const entries = yield* until(S1, runEnds(1));
            yield* Actions.call(send, { session: S1, id: I2, text: "谢谢" });
            return { entries, next: yield* nextRequest(models) };
          }),
          {
            more: onReply((value) =>
              Effect.sync(() => {
                values.push(value);
                return { ...value, content: [{ type: "text", text: editedText }], embeds: [shot] };
              }),
            ),
          },
        );
        const said = [{ type: "text", text: shotText }] as const;
        expect(values).toStrictEqual([{ session: S1, cwd: "/tmp/w", content: said, embeds: [] }]);
        expect(resultsIn(seen.entries)).toStrictEqual([
          { ...text(editedText), seen: seen.entries[2]?.seq, startedAt: 0, embeds: [shot] },
        ]);
        expect(seen.next.input.messages).toStrictEqual([
          user("打印机打印不了"),
          assistant([{ type: "text", text: editedText }]),
          user("谢谢"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves the model-result without an embeds field when no handler adds one or a handler fails, and does not run for a model error",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const ran: Array<string> = [];
        const entries = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, transient(0));
            yield* answer(models, text("no image"));
            yield* until(S1, runEnds(1));
            yield* Actions.call(send, { session: S1, id: I2, text: "再来" });
            yield* answer(models, text("fail"));
            return yield* until(S1, runEnds(2));
          }),
          {
            more: onReply((value) => {
              const [part] = value.content;
              const said = part?.type === "text" ? part.text : "";
              ran.push(said);
              return said === "fail" ? Effect.fail("disk full") : Effect.succeed(value);
            }),
          },
        );
        expect(ran).toStrictEqual(["no image", "fail"]);
        expect(resultsIn(entries).slice(1)).toStrictEqual([
          { ...text("no image"), seen: entries[3]?.seq, startedAt: 0 },
          { ...text("fail"), seen: entries[7]?.seq, startedAt: 0 },
        ]);
        expect(entries.at(-1)?.data).toStrictEqual({ _tag: "Done" });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "with no handler, a reply that shows a local image is stored as the model gave it, and the run goes on: its call is answered and the next request is sent",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const output = replyWith(content(shotText));
        const entries = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, output);
            yield* answer(models, text("ok"));
            return yield* until(S1, runEnds(1));
          }),
        );
        expect(resultsIn(entries)[0]).toStrictEqual({
          ...output,
          seen: entries[2]?.seq,
          startedAt: 0,
        });
        expect(kinds(entries).slice(3)).toStrictEqual([
          "model-result",
          "tool-result",
          "model-result",
          "run-end",
        ]);
        expect(entries.at(-1)?.data).toStrictEqual({ _tag: "Done" });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a handler that runs past its 10 seconds costs the reply its embeds, and the run goes on: the calls of the reply are answered and the next request is sent",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const held = yield* holding;
        const output = replyWith(content(shotText));
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* heldReply(models, held, output);
            yield* TestClock.adjust("9999 millis");
            yield* settle;
            const waiting = kinds(yield* readAll(S1));
            yield* TestClock.adjust("1 millis");
            const next = yield* nextRequest(models);
            yield* Deferred.succeed(held.release, undefined);
            yield* reply(next, text("Printed"));
            return { waiting, next, entries: yield* until(S1, runEnds(1)) };
          }),
          { more: held.more },
        );
        expect(seen.waiting).toStrictEqual(["model", "input", "run-start"]);
        expect(kinds(seen.entries).slice(3)).toStrictEqual([
          "model-result",
          "tool-result",
          "model-result",
          "run-end",
        ]);
        expect(resultsIn(seen.entries)[0]).toStrictEqual({
          ...output,
          seen: seen.entries[2]?.seq,
          startedAt: 0,
        });
        expect(seen.next.input.messages.slice(1)).toMatchObject([
          assistant(content(shotText)),
          { role: "result", call: "call_1" },
        ]);
        expect(seen.entries.at(-1)?.data).toStrictEqual({ _tag: "Done" });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "an interrupt during it stops the handler, writes the reply without embeds right before the run-end, and runs none of its calls, which the next request answers as interrupted",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const held = yield* holding;
        const called: Array<string> = [];
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* TestClock.adjust(5000);
            yield* heldReply(models, held, replyWith(content(shotText)));
            yield* TestClock.adjust(700);
            const interrupted = yield* Actions.call(interrupt, { session: S1 });
            const stopped = yield* Queue.take(held.events);
            const again = yield* Actions.call(interrupt, { session: S1 });
            yield* settle;
            const entries = yield* readAll(S1);
            yield* Actions.call(send, { session: S1, id: I2, text: "继续" });
            return { interrupted, stopped, again, entries, next: yield* nextRequest(models) };
          }),
          {
            more: () =>
              Effect.andThen(
                held.more(),
                Hooks.on(
                  LoopApi.hooks["tool-call"],
                  (value) => Effect.sync(() => (called.push(value.call.name), value)),
                  { stage: "extend" },
                ),
              ),
          },
        );
        expect(seen.stopped).toBe("interrupted");
        expect(shown(seen.entries).slice(2)).toStrictEqual([
          { kind: "run-start", key: null, data: {} },
          {
            kind: "model-result",
            key: null,
            data: { ...replyWith(content(shotText)), seen: seen.entries[2]?.seq, startedAt: 5000 },
          },
          { kind: "run-end", key: null, data: { _tag: "Interrupted" } },
        ]);
        expect(seen.entries[3]?.at).toBe(5700);
        expect(seen.interrupted).toStrictEqual({ _tag: "Interrupted", seq: seen.entries[4]?.seq });
        expect(seen.again).toStrictEqual({ _tag: "Idle" });
        expect(called).toStrictEqual([]);
        expect(seen.next.input.messages).toStrictEqual([
          user("打印机打印不了"),
          assistant(content(shotText)),
          {
            role: "result",
            call: "call_1",
            failed: true,
            parts: [{ type: "text", text: "interrupted: the run ended" }],
          },
          user("继续"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "an archive during it stops the handler and writes the reply before the run-end, and the session can then be deleted",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const held = yield* holding;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* heldReply(models, held, text(shotText));
            const archived = yield* Actions.call(archive, { session: S1, archived: true });
            const stopped = yield* Queue.take(held.events);
            const entries = yield* readAll(S1);
            const deleted = yield* Actions.call(LoopApi.actions.delete, { session: S1 });
            return { archived, stopped, entries, deleted };
          }),
          { more: held.more },
        );
        expect(seen.stopped).toBe("interrupted");
        expect(kinds(seen.entries).slice(2)).toStrictEqual([
          "run-start",
          "model-result",
          "run-end",
          "archive",
        ]);
        expect(resultsIn(seen.entries)).toStrictEqual([
          { ...text(shotText), seen: seen.entries[2]?.seq, startedAt: 0 },
        ]);
        expect(seen.archived).toStrictEqual({ _tag: "Archived", seq: seen.entries[5]?.seq });
        expect(seen.deleted).toStrictEqual({ _tag: "Deleted" });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "an input sent during it neither loses nor doubles the reply, which keeps its embeds, and the next run reads the input",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const held = yield* holding;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* heldReply(models, held, text(shotText));
            yield* Actions.call(send, { session: S1, id: I2, text: "还有墨盒" });
            yield* Deferred.succeed(held.release, undefined);
            const next = yield* nextRequest(models);
            return { entries: yield* readAll(S1), messages: next.input.messages };
          }),
          { more: held.more },
        );
        expect(kinds(seen.entries).slice(2)).toStrictEqual([
          "run-start",
          "input",
          "model-result",
          "run-end",
          "run-start",
        ]);
        expect(resultsIn(seen.entries)).toStrictEqual([
          { ...text(shotText), seen: seen.entries[2]?.seq, startedAt: 0, embeds: [shot] },
        ]);
        expect(seen.messages.at(-1)).toStrictEqual(user("还有墨盒"));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "an interrupt that comes once the reply is written, but before its run knows, does not write it twice",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const committed = yield* Deferred.make<void>();
        const slow: typeof transcript = {
          ...transcript,
          setup: () =>
            Effect.map(transcript.setup(), (handlers) => ({
              ...handlers,
              write: {
                run: (write, call) =>
                  Effect.tap(handlers.write.run(write, call), () =>
                    write.entries.length === 1 && write.entries[0]?.kind === "model-result"
                      ? Effect.andThen(Deferred.succeed(committed, undefined), Effect.never)
                      : Effect.void,
                  ),
              },
            })),
        };
        const entries = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, text(shotText));
            yield* Deferred.await(committed);
            yield* Actions.call(interrupt, { session: S1 });
            return yield* readAll(S1);
          }),
          {
            transcript: slow,
            more: onReply((value) => Effect.succeed({ ...value, embeds: [shot] })),
          },
        );
        expect(kinds(entries).slice(2)).toStrictEqual(["run-start", "model-result", "run-end"]);
        expect(resultsIn(entries)).toMatchObject([{ embeds: [shot] }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a pico that stops during it loses the reply, and the resumed run asks the model again and keeps one reply",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const held = yield* holding;
        const first = yield* scriptedModels;
        yield* asUi(first, heldReply(first, held, text(shotText)), { dir, more: held.more });
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            const again = yield* nextRequest(models);
            const left = kinds(yield* readAll(S1));
            yield* reply(again, text("Here it is"));
            return { left, messages: again.input.messages, end: yield* until(S1, runEnds(1)) };
          }),
          { dir },
        );
        expect(seen.left).toStrictEqual(["model", "input", "run-start", "resume"]);
        expect(seen.messages).toStrictEqual([user("打印机打印不了")]);
        expect(resultsIn(seen.end)).toMatchObject([text("Here it is")]);
      }).pipe(Effect.scoped),
  );
});
