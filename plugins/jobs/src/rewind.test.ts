import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { JobsApi } from "@usepico/jobs/api";
import { InputId, LoopApi } from "@usepico/loop/api";
import { fable, text } from "@usepico/models/testing";
import { rewind } from "@usepico/rewind";
import { RewindApi } from "@usepico/rewind/api";
import { rewindBefore } from "@usepico/rewind/testing";
import { Seq } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  begin,
  create,
  end,
  inputsKeyed,
  J1,
  nextRequest,
  readAll,
  reply,
  requestWaiting,
  S1,
  scriptedModels,
  settle,
  tempDir,
  until,
  user,
} from "../test/jobs.ts";
import { runEnds } from "@usepico/loop/testing";

const takenBack =
  "This work started in a part of the conversation that the user took back, so its start is not shown above.";

const said = (words: string) => ({
  role: "assistant",
  model: fable,
  parts: [{ type: "text", text: words }],
});

const id = (n: number) => InputId.make(`01KDVDNAZ9GMVY4WD7SY5WWXM${n}`);

const more = [["rewind", rewind]] as const;

const send = (n: number, words: string) =>
  Effect.flatMap(
    Actions.call(LoopApi.actions.send, { session: S1, id: id(n), text: words }),
    (sent) => (sent._tag === "Sent" ? Effect.succeed(sent.seq) : Effect.die("send did not write")),
  );

// Sends input n, runs `during` while its run is open, answers the run with words in lower case,
// and waits until `runs` runs have ended. Answers the input's seq.
const turn = <E = never, R = never>(
  models: Effect.Success<typeof scriptedModels>,
  n: number,
  words: string,
  runs: number,
  during: Effect.Effect<unknown, E, R> = Effect.void,
) =>
  Effect.gen(function* () {
    const seq = yield* send(n, words);
    const held = yield* nextRequest(models);
    yield* during;
    yield* reply(held, text(words.toLowerCase()));
    yield* until(S1, runEnds(runs));
    return seq;
  });

const textOf = (entry: { readonly data: unknown } | undefined) =>
  entry === undefined ? "" : (entry.data as { text: string }).text;

const startJob = begin({ id: J1, session: S1, title: "bun test" });
const finishJob = end({ id: J1, state: "done", report: "14 PASSED" });
const rewindTo = (input: Seq) => rewindBefore(S1, input);
const jobStart = Effect.map(
  Actions.call(JobsApi.actions.list, { session: S1 }),
  ({ jobs }) => jobs.find((job) => job.id === J1)?.start,
);
const countOf = (kind: string) => (entries: ReadonlyArray<{ readonly kind: string }>) =>
  entries.filter((entry) => entry.kind === kind).length;

describe("a job's report after a rewind", () => {
  it.effect(
    "stays in the request once, without the taken-back line, when the job started before the rewound message; the rewind and a restart after it start no run",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const dir = yield* tempDir;
        const first = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* create(S1);
            yield* turn(models, 1, "A", 1, startJob);
            const b = yield* turn(models, 2, "B", 2);
            yield* finishJob;
            yield* answer(models, text("noted"));
            yield* until(S1, runEnds(3));
            const before = countOf("run-start")(yield* readAll(S1));
            const rewound = yield* rewindTo(b);
            yield* settle;
            const entries = yield* readAll(S1);
            const idle = !(yield* requestWaiting(models));
            yield* send(3, "C");
            const request = yield* answer(models, text("c"));
            yield* until(S1, runEnds(4));
            return {
              b,
              start: yield* jobStart,
              rewound: rewound._tag,
              startedByRewind: countOf("run-start")(entries) - before,
              idle,
              messages: request.input.messages,
              stored: inputsKeyed(J1)(yield* readAll(S1)),
            };
          }),
          { dir, more },
        );
        const [report] = first.stored;
        expect(first.rewound).toBe("Rewound");
        expect(first.start).toBeLessThan(first.b);
        expect(first.startedByRewind).toBe(0);
        expect(first.idle).toBe(true);
        expect(report?.data).toMatchObject({ notice: true, start: first.start });
        const reported = textOf(report);
        expect(reported).toContain("14 PASSED");
        expect(first.messages).toStrictEqual([
          user("A"),
          said("a"),
          user(`[from pico/jobs]\n${reported}`),
          user("C"),
        ]);
        const restarted = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* settle;
            return {
              runStarts: countOf("run-start")(yield* readAll(S1)),
              idle: !(yield* requestWaiting(models)),
            };
          }),
          { dir, more },
        );
        expect(restarted).toStrictEqual({ runStarts: 4, idle: true });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "reaches a request with one taken-back line when the job started in the rewound part, also across a restart, and is left out when the job ended before the rewind",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const dir = yield* tempDir;
        const taken = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* create(S1);
            yield* turn(models, 1, "A", 1);
            const b = yield* turn(models, 2, "B", 2, startJob);
            const start = yield* jobStart;
            yield* rewindTo(b);
            yield* send(3, "C");
            yield* answer(models, text("c"));
            yield* until(S1, runEnds(3));
            return { b, start };
          }),
          { dir, more },
        );
        expect(taken.start).toBeGreaterThanOrEqual(taken.b);
        const second = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* finishJob;
            const request = yield* answer(models, text("noted"));
            yield* until(S1, runEnds(4));
            return {
              messages: request.input.messages,
              waiting: yield* requestWaiting(models),
              stored: inputsKeyed(J1)(yield* readAll(S1)),
            };
          }),
          { dir, more },
        );
        const [report] = second.stored;
        const reported = textOf(report);
        expect(reported).not.toContain("took back");
        expect(second.messages).toStrictEqual([
          user("A"),
          said("a"),
          user("C"),
          said("c"),
          user(`[from pico/jobs]\n${takenBack}\n${reported}`),
        ]);
        expect(second.waiting).toBe(false);

        const early = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* create(S1);
            yield* turn(models, 1, "A", 1);
            const b = yield* turn(models, 2, "B", 2, startJob);
            yield* finishJob;
            yield* answer(models, text("noted"));
            yield* until(S1, runEnds(3));
            yield* rewindTo(b);
            yield* send(3, "C");
            return (yield* answer(models, text("c"))).input.messages;
          }),
          { more },
        );
        expect(early).toStrictEqual([user("A"), said("a"), user("C")]);
      }).pipe(Effect.scoped),
  );
});

const filesLine =
  "The conversation went back to an earlier point. Files are not restored with it, so they may have changed in another version of the conversation. Read a file again before you rely on what this conversation says about it.";

describe("a job's report after a return to the version the job started in", () => {
  it.effect(
    "shows the report written in version 2 once, without the taken-back line, when the conversation goes back to version 1; the return starts no run, also across a restart",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const dir = yield* tempDir;
        const first = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* create(S1);
            yield* turn(models, 1, "A", 1);
            const b = yield* turn(models, 2, "B", 2, startJob);
            const endOne = (yield* readAll(S1)).at(-1)?.seq;
            yield* rewindTo(b);
            yield* turn(models, 3, "B2", 3);
            yield* finishJob;
            const inVersionTwo = yield* answer(models, text("noted"));
            yield* until(S1, runEnds(4));
            const before = countOf("run-start")(yield* readAll(S1));
            const returned = yield* Actions.call(RewindApi.actions.to, {
              session: S1,
              id: id(9),
              after: endOne ?? Seq.make(0),
            });
            yield* settle;
            const startedByReturn = countOf("run-start")(yield* readAll(S1)) - before;
            const idle = !(yield* requestWaiting(models));
            yield* send(4, "D");
            const request = yield* answer(models, text("d"));
            yield* until(S1, runEnds(5));
            return {
              inVersionTwo: inVersionTwo.input.messages,
              returned: returned._tag,
              startedByReturn,
              idle,
              messages: request.input.messages,
              stored: inputsKeyed(J1)(yield* readAll(S1)),
            };
          }),
          { dir, more },
        );
        const [report] = first.stored;
        const reported = textOf(report);
        expect(first.inVersionTwo.at(-1)).toStrictEqual(
          user(`[from pico/jobs]\n${takenBack}\n${reported}`),
        );
        expect(first.returned).toBe("Rewound");
        expect(first.startedByReturn).toBe(0);
        expect(first.idle).toBe(true);
        expect(first.stored).toHaveLength(1);
        expect(first.messages).toStrictEqual([
          user("A"),
          said("a"),
          user("B"),
          said("b"),
          user(`[from pico/jobs]\n${reported}`),
          user(`${filesLine}\nD`),
        ]);
        const restarted = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* settle;
            return {
              runStarts: countOf("run-start")(yield* readAll(S1)),
              idle: !(yield* requestWaiting(models)),
            };
          }),
          { dir, more },
        );
        expect(restarted).toStrictEqual({ runStarts: 5, idle: true });
      }).pipe(Effect.scoped),
  );
});
