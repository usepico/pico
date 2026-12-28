import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { SessionToolsApi } from "@usepico/session-tools/api";
import { sessions } from "@usepico/sessions";
import { SessionId } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  callVia,
  create,
  R1,
  runEnds,
  scriptedModels,
  spawnVia,
  started,
  tempDir,
  text,
  until,
} from "../test/session-tools.ts";

const R2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");

describe("session_send", () => {
  it.effect(
    "sends to a running child and to a settled one, refuses a session of another parent and a deleted child, and says so in the texts the model reads",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            const { child } = yield* spawnVia(models, R1, {
              prompt: "x",
              cwd: dir,
              title: "Find it",
            });
            if (child === undefined) return yield* Effect.die("no child");
            const running = yield* callVia(models, R1, "session_send", { child, prompt: "more" });
            yield* answer(models, R1, text("等着"));
            yield* until(R1, runEnds(1));
            yield* answer(models, child, text("ok"));
            yield* answer(models, child, text("done"));
            yield* until(child, runEnds(2));
            const settled = yield* callVia(models, R1, "session_send", { child, prompt: "again" });
            yield* create(R2, dir);
            const other = yield* Actions.call(SessionToolsApi.actions.send, {
              child,
              prompt: "x",
              session: R2,
            });
            return { child, running: running.result, settled: settled.result, other };
          }),
        );
        const sent = (child: string) => ({
          failed: false,
          text: `Sent to session ${child}. Its report arrives as a notice when it finishes.`,
          output: { _tag: "Sent" },
        });
        expect(seen.running).toMatchObject(sent(seen.child));
        expect(seen.settled).toMatchObject(sent(seen.child));
        expect(seen.other).toStrictEqual({
          _tag: "NotYourChild",
          child: seen.child,
          text: `You cannot send to session ${seen.child}: you did not start it, or it was deleted. Send only to the sessions session_spawn started for you that were not deleted.`,
        });
      }).pipe(Effect.scoped),
  );

  it.effect("says a child that is being deleted cannot take messages", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const deleting: typeof sessions = {
        ...sessions,
        setup: () =>
          Effect.map(sessions.setup(), (handlers) => ({
            ...handlers,
            send: { run: ({ child }) => Effect.succeed({ _tag: "Deleted", child } as never) },
          })),
      };
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* create(R1, dir);
          return yield* Actions.call(SessionToolsApi.actions.send, {
            child: R2,
            prompt: "x",
            session: R1,
          });
        }),
        { sessions: deleting },
      );
      expect(seen).toStrictEqual({
        _tag: "Deleted",
        child: R2,
        text: `Session ${R2} was deleted or is being deleted, so it cannot take messages. Start a new session with session_spawn if the work still needs one.`,
      });
    }).pipe(Effect.scoped),
  );
});
