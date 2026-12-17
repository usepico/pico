import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import {
  asUi,
  create,
  inputsFrom,
  R1,
  reply,
  runEnds,
  scriptedModels,
  sendDirectly,
  spawnDirectly,
  tempDir,
  text,
  until,
} from "../test/sessions.ts";

const rewind = (session: SessionId) =>
  Actions.call(TranscriptApi.actions.write, {
    session,
    entries: [{ kind: "rewind", data: { to: 1 } }],
  });

const reports = (count: number) => (entries: Parameters<typeof inputsFrom>[0]) =>
  inputsFrom(entries, "pico/jobs").length >= count;

describe("a child session whose transcript holds entries of another plugin", () => {
  it.effect("reports each busy period as if those entries were not there", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* create(R1, dir);
          const spawned = yield* spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 });
          if (spawned._tag !== "Spawned") return yield* Effect.die("no child");
          const child = spawned.session;
          const first = yield* models.next(child);
          yield* rewind(child);
          yield* reply(first, text("ok"));
          yield* until(R1, reports(1));
          yield* rewind(child);
          yield* sendDirectly({ child, prompt: "Now say done", session: R1 });
          const second = yield* models.next(child);
          yield* rewind(child);
          yield* reply(second, text("done"));
          return {
            child,
            parent: yield* until(R1, reports(2)),
            childEntries: yield* until(child, runEnds(2)),
          };
        }),
      );
      const { child } = seen;
      expect(seen.childEntries.map(({ kind }) => kind)).toStrictEqual([
        "model",
        "input",
        "run-start",
        "rewind",
        "model-result",
        "run-end",
        "rewind",
        "input",
        "run-start",
        "rewind",
        "model-result",
        "run-end",
      ]);
      expect(
        inputsFrom(seen.parent, "pico/jobs").map(({ text }) => text.split("\n").slice(1)),
      ).toStrictEqual([
        [`Session ${child} finished 1 run since its last report.`, "Run 1 final reply:", "ok"],
        [`Session ${child} finished 1 run since its last report.`, "Run 1 final reply:", "done"],
      ]);
    }).pipe(Effect.scoped),
  );
});
