import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi, type LoopEntry } from "@usepico/loop/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  assistant,
  call,
  create,
  fable,
  input,
  interrupt,
  notify,
  readAll,
  replyWith,
  result,
  S1,
  said,
  send,
  type Session,
  text,
  untilRunEnds,
  user,
  withSession,
  writeText,
} from "../test/prune.ts";

const start = Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });

const sendText = (nth: number, words: string) =>
  Actions.call(send, { session: S1, id: input(nth), text: words });

const thinking = { type: "thinking", text: "先查打印队列" } as const;

// R1 ends Done after a call and its result; its last reply has thinking and a native. R2 is
// interrupted while its call c2 runs. R3 starts with U3, and its first request is returned.
const threeRuns = ({ answer, held }: Session) =>
  Effect.gen(function* () {
    yield* start;
    yield* sendText(1, "U1");
    yield* answer(replyWith([thinking, call("c1")]));
    yield* answer(replyWith([thinking, { type: "text", text: "c1" }], { signed: "R1" }));
    yield* untilRunEnds(S1, 1);
    yield* sendText(2, "U2");
    yield* answer(replyWith([call("c2")]));
    yield* held("c2");
    yield* Actions.call(interrupt, { session: S1 });
    yield* untilRunEnds(S1, 2);
    yield* sendText(3, "U3");
  });

const messages = (seen: ReadonlyArray<{ readonly messages: unknown }>) =>
  seen.map(({ messages }) => messages);

describe("the entries pico/prune keeps up to the last run that ended Done", () => {
  it.effect(
    "are the inputs and the last text reply of each run, as text alone with no native; the interrupted run after it reaches the model whole",
    () =>
      Effect.gen(function* () {
        const { seen } = yield* withSession((session) =>
          Effect.gen(function* () {
            yield* threeRuns(session);
            yield* session.next;
          }),
        );
        expect(messages(seen).at(-1)).toStrictEqual([
          user("U1"),
          said("c1"),
          user("U2"),
          assistant([call("c2")]),
          result("c2", true, "interrupted: the run ended"),
          user("U3"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fold an interrupted run once a later run ends Done, so a reply with calls alone leaves no message",
    () =>
      Effect.gen(function* () {
        const { seen } = yield* withSession((session) =>
          Effect.gen(function* () {
            yield* threeRuns(session);
            yield* session.answer(text("c3"));
            yield* untilRunEnds(S1, 3);
            yield* sendText(4, "U4");
            yield* session.next;
          }),
        );
        expect(messages(seen).at(-1)).toStrictEqual([
          user("U1"),
          said("c1"),
          user("U2"),
          user("U3"),
          said("c3"),
          user("U4"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keep of each run the last reply that has text, though a later reply of the run has calls alone",
    () =>
      Effect.gen(function* () {
        const { seen } = yield* withSession(({ answer, held, next }) =>
          Effect.gen(function* () {
            yield* start;
            yield* sendText(1, "U1");
            yield* answer(replyWith([{ type: "text", text: "a" }, call("c1")]));
            yield* answer(replyWith([{ type: "text", text: "b" }, call("c4")]));
            yield* answer(replyWith([call("c3")]));
            yield* held("c3");
            yield* Actions.call(interrupt, { session: S1 });
            yield* untilRunEnds(S1, 1);
            yield* sendText(2, "U2");
            yield* answer(text("done"));
            yield* untilRunEnds(S1, 2);
            yield* sendText(3, "U3");
            yield* next;
          }),
        );
        expect(messages(seen).at(-1)).toStrictEqual([
          user("U1"),
          said("b"),
          user("U2"),
          said("done"),
          user("U3"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("keep a notice that came in during a folded run as a message at its place", () =>
    Effect.gen(function* () {
      const { seen } = yield* withSession(({ answer, next, reply }) =>
        Effect.gen(function* () {
          yield* start;
          yield* sendText(1, "U1");
          const first = yield* next;
          yield* Actions.call(notify, { session: S1, id: input(2), text: "job 7 finished" });
          yield* reply(first, replyWith([call("c1")]));
          yield* answer(text("c1"));
          yield* untilRunEnds(S1, 1);
          yield* sendText(3, "U3");
          yield* next;
        }),
      );
      expect(messages(seen).at(-1)).toStrictEqual([
        user("U1"),
        user("[from test/ui]\njob 7 finished"),
        said("c1"),
        user("U3"),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keep a notice that came in while the run's last reply was written after that reply",
    () =>
      Effect.gen(function* () {
        const { seen } = yield* withSession(({ answer, next, reply }) =>
          Effect.gen(function* () {
            yield* start;
            yield* sendText(1, "U1");
            const first = yield* next;
            yield* Actions.call(notify, { session: S1, id: input(2), text: "job 7 finished" });
            yield* reply(first, text("c1"));
            yield* untilRunEnds(S1, 1);
            yield* answer(text("c2"));
            yield* untilRunEnds(S1, 2);
            yield* sendText(3, "U3");
            yield* next;
          }),
        );
        expect(messages(seen).at(-1)).toStrictEqual([
          user("U1"),
          said("c1"),
          user("[from test/ui]\njob 7 finished"),
          said("c2"),
          user("U3"),
        ]);
      }).pipe(Effect.scoped),
  );
});

describe("the request pico/prune passes on", () => {
  it.effect(
    "holds each kept entry, the rewritten reply included, at its seq in the transcript",
    () =>
      Effect.gen(function* () {
        const passed: Array<ReadonlyArray<LoopEntry>> = [];
        const { value } = yield* withSession(
          (session) =>
            Effect.gen(function* () {
              yield* threeRuns(session);
              yield* session.next;
              return yield* readAll(S1);
            }),
          {
            more: () =>
              Hooks.on(
                LoopApi.hooks.request,
                (request) =>
                  Effect.sync(() => {
                    passed.push(request.entries);
                    return request;
                  }),
                { stage: "check" },
              ),
          },
        );
        const cut = value.findIndex(({ kind }) => kind === "run-end");
        const u1 = value.find(({ kind }) => kind === "input");
        const c1 = value.slice(0, cut).findLast(({ kind }) => kind === "model-result");
        expect(passed.at(-1)?.map(({ seq, kind }) => ({ seq, kind }))).toStrictEqual(
          [u1, c1, ...value.slice(cut + 1)].map((entry) => ({
            seq: entry?.seq,
            kind: entry?.kind,
          })),
        );
        expect(passed.at(-1)?.[1]?.data).toMatchObject({ content: [{ type: "text", text: "c1" }] });
      }).pipe(Effect.scoped),
  );

  it.effect("keeps an entry of a kind pico/loop does not write, at its seq and with its data", () =>
    Effect.gen(function* () {
      const passed: Array<ReadonlyArray<LoopEntry>> = [];
      const { value } = yield* withSession(
        ({ answer, next }) =>
          Effect.gen(function* () {
            yield* start;
            yield* sendText(1, "U1");
            yield* answer(text("c1"));
            yield* untilRunEnds(S1, 1);
            yield* Actions.call(TranscriptApi.actions.write, {
              session: S1,
              entries: [{ kind: "acme-note", data: { x: 1 } }],
            });
            yield* sendText(2, "U2");
            yield* answer(text("c2"));
            yield* untilRunEnds(S1, 2);
            yield* sendText(3, "U3");
            yield* next;
            return yield* readAll(S1);
          }),
        {
          more: () =>
            Hooks.on(
              LoopApi.hooks.request,
              (request) => Effect.sync(() => (passed.push(request.entries), request)),
              { stage: "check" },
            ),
        },
      );
      const note = value.find(({ kind }) => kind === "acme-note");
      expect(passed.at(-1)?.map(({ kind }) => kind)).toStrictEqual([
        "input",
        "model-result",
        "acme-note",
        "input",
        "model-result",
        "input",
        "run-start",
      ]);
      expect(passed.at(-1)?.[2]).toStrictEqual({
        seq: note?.seq,
        kind: "acme-note",
        key: null,
        data: { x: 1 },
      });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "drops entries in filter, so an extend handler of a plugin whose name sorts after pico/prune sees every entry of the transcript",
    () =>
      Effect.gen(function* () {
        const extended: Array<ReadonlyArray<LoopEntry>> = [];
        const { value } = yield* withSession(
          (session) =>
            Effect.gen(function* () {
              yield* threeRuns(session);
              yield* session.next;
              return yield* readAll(S1);
            }),
          {
            more: () =>
              Hooks.on(
                LoopApi.hooks.request,
                (request) =>
                  Effect.sync(() => {
                    extended.push(request.entries);
                    return request;
                  }),
                { stage: "extend" },
              ),
          },
        );
        expect(extended.at(-1)?.map(({ seq, kind }) => ({ seq, kind }))).toStrictEqual(
          value.map(({ seq, kind }) => ({ seq, kind })),
        );
      }).pipe(Effect.scoped),
  );
});

describe("a session with no run that ended Done", () => {
  it.effect("sends the model the messages it sends without pico/prune", () =>
    Effect.gen(function* () {
      const script = ({ answer, held, next }: Session) =>
        Effect.gen(function* () {
          yield* start;
          yield* sendText(1, "U1");
          yield* answer(replyWith([thinking, call("c1")]));
          yield* answer(replyWith([{ type: "text", text: "a" }, call("c2")], { signed: "R1" }));
          yield* held("c2");
          yield* Actions.call(interrupt, { session: S1 });
          yield* untilRunEnds(S1, 1);
          yield* sendText(2, "U2");
          yield* next;
        });
      const pruned = yield* withSession(script);
      const plain = yield* withSession(script, { withoutPrune: true });
      expect(messages(pruned.seen)).toStrictEqual(messages(plain.seen));
      expect(messages(plain.seen).at(-1)).toHaveLength(6);
    }).pipe(Effect.scoped),
  );
});

describe("pico/prune and the transcript", () => {
  it.effect("writes no entry to the transcript, though the model reads its INDEX notice", () =>
    Effect.gen(function* () {
      const { value, seen } = yield* withSession(({ answer, index }) =>
        Effect.gen(function* () {
          yield* writeText(index, "- src/a.ts — where? a finding\n");
          yield* start;
          yield* sendText(1, "U1");
          yield* answer(replyWith([call("c1")]));
          yield* answer(text("c1"));
          yield* untilRunEnds(S1, 1);
          yield* sendText(2, "U2");
          yield* answer(text("c2"));
          return { index, entries: yield* untilRunEnds(S1, 2) };
        }),
      );
      expect(value.entries.map(({ kind }) => kind)).toStrictEqual([
        "model",
        "input",
        "run-start",
        "model-result",
        "tool-result",
        "model-result",
        "run-end",
        "input",
        "run-start",
        "model-result",
        "run-end",
      ]);
      expect(
        value.entries.filter(({ kind }) => kind === "input").map(({ data }) => data),
      ).toStrictEqual([
        { from: "test/ui", text: "U1" },
        { from: "test/ui", text: "U2" },
      ]);
      expect(messages(seen).at(-1)).toStrictEqual([
        user("U1"),
        said("c1"),
        user("U2"),
        user(`[from pico/prune]\n${value.index}\n- src/a.ts — where? a finding`),
      ]);
    }).pipe(Effect.scoped),
  );
});
