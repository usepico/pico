import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { ActionFailed, Actions, Hooks, KernelApi } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { ToolCallId, ToolName } from "@usepico/models/api";
import { Seq } from "@usepico/transcript/api";
import {
  acmeNotifier,
  answer,
  asUi,
  fable,
  I1,
  I2,
  I3,
  nextRequest,
  readAll,
  replyWith,
  runEnds,
  S1,
  S2,
  scriptedModels,
  settle,
  shown,
  started,
  tempDir,
  text,
  until,
  user,
} from "../../test/loop.ts";

const { create, interrupt, archive, notify, send } = LoopApi.actions;
const resumeRuns = LoopApi.hooks["resume-runs"];

const pausing = () =>
  Hooks.on(resumeRuns, () => Effect.succeed({ resume: false }), { stage: "extend" });

const kinds = (entries: ReadonlyArray<{ readonly kind: string }>) =>
  entries.map(({ kind }) => kind);

const startNotice = { session: S1, id: I2, text: "job j1 done", start: Seq.make(0) };

const openRun = Effect.gen(function* () {
  const dir = yield* tempDir;
  const models = yield* scriptedModels;
  yield* asUi(models, Effect.andThen(started, nextRequest(models)), { dir });
  return dir;
});

const idleSession = Effect.gen(function* () {
  const dir = yield* tempDir;
  const models = yield* scriptedModels;
  yield* asUi(
    models,
    Effect.gen(function* () {
      yield* started;
      yield* answer(models, text("好的"));
      yield* until(S1, runEnds(1));
    }),
    { dir },
  );
  return dir;
});

const notice = (id: typeof I2, said: string) => ({
  session: S1,
  id,
  text: said,
  start: Seq.make(0),
});

const callOf = (id: string, name: string) =>
  ({ type: "call", id: ToolCallId.make(id), name: ToolName.make(name), input: {} }) as const;

const fromAcme = (said: string) => user(`[from acme/notifier]\n${said}`);

describe("the resume-runs hook", () => {
  it.effect(
    "keeps an open run paused with no request and no entry, and the next start without the handler resumes it with no message",
    () =>
      Effect.gen(function* () {
        const dir = yield* openRun;
        const models = yield* scriptedModels;
        const before = yield* asUi(
          models,
          Effect.gen(function* () {
            const before = yield* readAll(S1);
            yield* settle;
            expect(yield* readAll(S1)).toStrictEqual(before);
            return before;
          }),
          { dir, more: pausing },
        );
        expect(models.seen).toStrictEqual([]);
        const resumed = yield* scriptedModels;
        const entries = yield* asUi(
          resumed,
          Effect.andThen(answer(resumed, text("先看一下电源")), until(S1, runEnds(1))),
          { dir },
        );
        expect(kinds(entries)).toStrictEqual([
          ...kinds(before),
          "resume",
          "model-result",
          "run-end",
        ]);
        expect(resumed.seen.map(({ messages }) => messages)).toStrictEqual([
          [user("打印机打印不了")],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "goes on with a message, and the request holds the earlier message and the new one",
    () =>
      Effect.gen(function* () {
        const dir = yield* openRun;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            const sent = yield* Actions.call(send, { session: S1, id: I2, text: "还是不行" });
            const request = yield* answer(models, text("换根线"));
            return { sent, request: request.input, entries: yield* until(S1, runEnds(1)) };
          }),
          { dir, more: pausing },
        );
        expect(seen.sent._tag).toBe("Sent");
        expect(kinds(seen.entries)).toStrictEqual([
          "model",
          "input",
          "run-start",
          "input",
          "resume",
          "model-result",
          "run-end",
        ]);
        expect(seen.request.messages).toStrictEqual([user("打印机打印不了"), user("还是不行")]);
        expect(models.seen).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stores a notice for an idle session and a second for the run it made, starts nothing, and the next start without the handler runs both",
    () =>
      Effect.gen(function* () {
        const dir = yield* idleSession;
        const acme = yield* acmeNotifier;
        const models = yield* scriptedModels;
        const stored = yield* asUi(
          models,
          Effect.gen(function* () {
            const first = yield* acme.as(Actions.call(notify, notice(I2, "job j1 done")));
            const second = yield* acme.as(Actions.call(notify, notice(I3, "job j2 done")));
            yield* settle;
            return { first, second, entries: yield* readAll(S1) };
          }),
          { dir, more: pausing, acme: acme.plugin },
        );
        expect([stored.first._tag, stored.second._tag]).toStrictEqual(["Sent", "Sent"]);
        expect(kinds(stored.entries).slice(-3)).toStrictEqual(["input", "run-start", "input"]);
        expect(models.seen).toStrictEqual([]);
        const resumed = yield* scriptedModels;
        const entries = yield* asUi(
          resumed,
          Effect.andThen(answer(resumed, text("收到")), until(S1, runEnds(2))),
          { dir },
        );
        expect(kinds(entries).slice(-3)).toStrictEqual(["resume", "model-result", "run-end"]);
        const [request] = resumed.seen;
        expect(request?.messages.slice(2)).toStrictEqual([
          fromAcme("job j1 done"),
          fromAcme("job j2 done"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("starts a notice's run in an idle session once a message has been sent to it", () =>
    Effect.gen(function* () {
      const dir = yield* idleSession;
      const acme = yield* acmeNotifier;
      const models = yield* scriptedModels;
      const request = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* Actions.call(send, { session: S1, id: I2, text: "再问一个" });
          yield* answer(models, text("好"));
          yield* until(S1, runEnds(2));
          yield* acme.as(Actions.call(notify, notice(I3, "job j1 done")));
          return (yield* answer(models, text("收到"))).input;
        }),
        { dir, more: pausing, acme: acme.plugin },
      );
      expect(request.messages.at(-1)).toStrictEqual(fromAcme("job j1 done"));
    }).pipe(Effect.scoped),
  );

  it.effect("runs a new session as before, its later notice included", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const acme = yield* acmeNotifier;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* started;
          yield* answer(models, text("好的"));
          yield* until(S1, runEnds(1));
          yield* acme.as(Actions.call(notify, notice(I2, "job j1 done")));
          const request = yield* answer(models, text("收到"));
          yield* until(S1, runEnds(2));
          return request.input;
        }),
        { dir, more: pausing, acme: acme.plugin },
      );
      expect(seen.messages.at(-1)).toStrictEqual(fromAcme("job j1 done"));
    }).pipe(Effect.scoped),
  );

  it.effect("wakes only the session a message was sent to", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models1 = yield* scriptedModels;
      yield* asUi(
        models1,
        Effect.gen(function* () {
          for (const [id, input] of [
            [S1, I1],
            [S2, I2],
          ] as const) {
            yield* Actions.call(create, { id, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: id, id: input, text: `hello ${id}` });
          }
          yield* nextRequest(models1);
          yield* nextRequest(models1);
        }),
        { dir },
      );
      const models = yield* scriptedModels;
      const entries = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* Actions.call(send, { session: S1, id: I3, text: "more" });
          yield* answer(models, text("ok"));
          yield* until(S1, runEnds(1));
          yield* settle;
          return yield* readAll(S2);
        }),
        { dir, more: pausing },
      );
      expect(models.seen).toHaveLength(1);
      expect(kinds(entries)).toStrictEqual(["model", "input", "run-start"]);
    }).pipe(Effect.scoped),
  );

  it.effect("wakes nothing for a send answered Duplicate", () =>
    Effect.gen(function* () {
      const dir = yield* openRun;
      const models = yield* scriptedModels;
      const sent = yield* asUi(
        models,
        Effect.gen(function* () {
          const sent = yield* Actions.call(send, {
            session: S1,
            id: I1,
            text: "打印机打印不了",
          });
          yield* settle;
          return sent;
        }),
        { dir, more: pausing },
      );
      expect(sent._tag).toBe("Duplicate");
      expect(models.seen).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("resumes when the handler fails", () =>
    Effect.gen(function* () {
      const dir = yield* openRun;
      const models = yield* scriptedModels;
      yield* asUi(models, Effect.andThen(nextRequest(models), settle), {
        dir,
        more: () =>
          Hooks.on(resumeRuns, () => ActionFailed.failed("cannot tell"), { stage: "extend" }),
      });
      expect(models.seen).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a run that waits for a tool's answer waiting through a paused start and a normal start",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const asking = () =>
          Hooks.on(
            LoopApi.hooks["tool-call"],
            (value) =>
              Effect.andThen(
                Actions.call(LoopApi.actions["wait-for-user"], { session: value.session }),
                Effect.never,
              ),
            { stage: "extend" },
          );
        const models1 = yield* scriptedModels;
        yield* asUi(
          models1,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models1, replyWith([callOf("c1", "asker")]));
            yield* until(S1, (all) => kinds(all).includes("wait-for-user"));
          }),
          { dir, more: asking },
        );
        const paused = yield* scriptedModels;
        const during = yield* asUi(paused, Effect.andThen(settle, readAll(S1)), {
          dir,
          more: pausing,
        });
        expect(kinds(during).at(-1)).toBe("wait-for-user");
        const models = yield* scriptedModels;
        const entries = yield* asUi(models, until(S1, runEnds(1)), {
          dir,
          more: () =>
            Hooks.on(
              LoopApi.hooks["resume-tool-call"],
              (value) => Effect.succeed({ ...value, result: { failed: false, text: "Answered." } }),
              { stage: "extend" },
            ),
        });
        expect(entries.at(-1)?.data).toStrictEqual({ _tag: "WaitingForUser" });
        expect([paused.seen, models.seen]).toStrictEqual([[], []]);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps an idle session paused when a notice for it arrives while pico starts", () =>
    Effect.gen(function* () {
      const dir = yield* idleSession;
      const models = yield* scriptedModels;
      const notified = yield* Deferred.make<unknown>();
      const entries = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* Deferred.await(notified);
          yield* settle;
          return yield* readAll(S1);
        }),
        {
          dir,
          more: () =>
            Effect.andThen(
              pausing(),
              Hooks.on(
                KernelApi.hooks.started,
                () =>
                  Effect.asVoid(
                    Effect.forkDetach(
                      Effect.flatMap(Actions.call(notify, notice(I2, "job j1 done")), (sent) =>
                        Deferred.succeed(notified, sent),
                      ),
                    ),
                  ),
                { stage: "init" },
              ),
            ),
        },
      );
      expect(kinds(entries).slice(-2)).toStrictEqual(["input", "run-start"]);
      expect(models.seen).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("lets a person interrupt and archive a paused session", () =>
    Effect.gen(function* () {
      const dir = yield* openRun;
      const models = yield* scriptedModels;
      const entries = yield* asUi(
        models,
        Effect.gen(function* () {
          const interrupted = yield* Actions.call(interrupt, { session: S1 });
          yield* Actions.call(notify, notice(I2, "job j1 done")).pipe(Effect.ignore);
          const archived = yield* Actions.call(archive, { session: S1, archived: true });
          yield* settle;
          return { interrupted, archived, entries: yield* readAll(S1) };
        }),
        { dir, more: pausing },
      );
      expect(entries.interrupted._tag).toBe("Interrupted");
      expect(entries.archived._tag).toBe("Archived");
      expect(kinds(entries.entries)).toStrictEqual([
        "model",
        "input",
        "run-start",
        "run-end",
        "input",
        "archive",
      ]);
      expect(shown(entries.entries)[3]?.data).toStrictEqual({ _tag: "Interrupted" });
      expect(models.seen).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );
});
