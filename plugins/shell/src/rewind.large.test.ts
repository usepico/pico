import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import { Actions } from "@usepico/kernel-api";
import { JobsApi } from "@usepico/jobs/api";
import { InputId, LoopApi } from "@usepico/loop/api";
import { type ScriptedModels } from "@usepico/models/testing";
import { rewind } from "@usepico/rewind";
import { RewindApi } from "@usepico/rewind/api";
import type { Entry } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  calls,
  commandDirs,
  gated,
  I2,
  killedAtEnd,
  notices,
  polled,
  released,
  S1,
  scriptedModels,
  started,
  tempDir,
  text,
  until,
} from "../test/shell.ts";

const C = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXM3");
const more = [["rewind", rewind]] as const;

// Answers every request with a short text, and keeps what each one sent.
const recording = (models: ScriptedModels, seen: Array<ReadonlyArray<string>>) =>
  Effect.forkScoped(
    Effect.forever(
      Effect.flatMap(Queue.take(models.requests), (request) => {
        seen.push(
          request.input.messages.map(
            (message) =>
              `${message.role}: ${message.parts
                .map((part) =>
                  part.type === "text"
                    ? part.text
                    : part.type === "call"
                      ? `call ${part.name}`
                      : part.type,
                )
                .join(" | ")}`,
          ),
        );
        return Deferred.succeed(request.answer, text("ok"));
      }),
    ),
  );

const jobsOf = Effect.map(Actions.call(JobsApi.actions.list, { session: S1 }), ({ jobs }) => jobs);

const newJob = polled(Effect.map(jobsOf, (jobs) => jobs[0]));

const sendC = Effect.flatMap(
  Actions.call(LoopApi.actions.send, { session: S1, id: C, text: "C" }),
  (sent) => (sent._tag === "Sent" ? Effect.succeed(sent.seq) : Effect.die("send did not write")),
);

const settled = (entries: ReadonlyArray<Entry>) =>
  entries.at(-1)?.kind === "run-end" && notices(entries).length > 0;

// A sends the model to run a command that outlives the 30 s wait in the foreground. B is sent while
// it is still there. The command becomes a job, ends with "14 PASSED", B is rewound and C is sent.
const scenario = (restart: "never" | "after the job" | "in the foreground") =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const cwd = yield* tempDir;
    yield* killedAtEnd(dir);
    const models = yield* scriptedModels;
    const seen: Array<ReadonlyArray<string>> = [];
    const finish = Effect.gen(function* () {
      yield* released(cwd);
      yield* until(S1, settled);
      const b = (yield* until(S1, () => true)).find(
        ({ kind, data }) => kind === "input" && (data as { text?: string }).text === "B",
      )?.seq;
      if (b === undefined) return yield* Effect.die("B was not written");
      const listed = yield* newJob;
      yield* Actions.call(RewindApi.actions.to, { session: S1, input: b });
      const before = seen.length;
      yield* sendC;
      yield* polled(Effect.sync(() => (seen.length > before ? true : undefined)));
      return { b, start: listed?.start, request: seen.at(-1) };
    });
    const first = yield* asUi(
      dir,
      models,
      Effect.gen(function* () {
        yield* started(cwd, S1, "A");
        yield* answer(models, calls("bash", { command: gated("14 PASSED"), title: "tests" }));
        yield* recording(models, seen);
        yield* polled(Effect.map(commandDirs(dir), (all) => (all.length === 1 ? true : undefined)));
        const place = (yield* until(S1, () => true)).at(-1)?.seq;
        const sent = yield* Actions.call(LoopApi.actions.send, {
          session: S1,
          id: I2,
          text: "B",
        });
        const b = sent._tag === "Sent" ? sent.seq : -1;
        if (restart === "in the foreground") return { b, place, done: undefined };
        const job = yield* newJob;
        if (restart === "after the job") return { b, place, done: undefined, job };
        return { b, place, done: yield* finish, job };
      }),
      { more },
    );
    const done =
      first.done ??
      (yield* asUi(dir, models, Effect.andThen(recording(models, seen), finish), { more }));
    return { ...done, place: first.place };
  }).pipe(Effect.scoped);

describe("a job that started in the foreground, after a rewind to a message sent meanwhile", () => {
  for (const restart of ["never", "after the job", "in the foreground"] as const) {
    it.live(
      `${restart}: starts before the message, and its report stays in the model's request`,
      () =>
        Effect.gen(function* () {
          const { b, place, start, request } = yield* scenario(restart);
          expect(start).toBe(place);
          expect(start).toBeLessThan(b);
          expect(request?.filter((line) => line.includes("14 PASSED")).length).toBe(1);
          expect(request?.some((line) => line.includes("taken back"))).toBe(false);
          expect(request?.some((line) => line === "user: B")).toBe(false);
          const at = (match: (line: string) => boolean) => request?.findIndex(match) ?? -1;
          const a = at((line) => line === "user: A");
          const call = at((line) => line === "assistant: call bash");
          const report = at((line) => line.includes("14 PASSED"));
          const c = at((line) => line === "user: C");
          expect([a, call, report, c].every((index) => index >= 0)).toBe(true);
          expect(a).toBeLessThan(call);
          expect(call).toBeLessThan(report);
          expect(report).toBeLessThan(c);
        }),
      120_000,
    );
  }
});
