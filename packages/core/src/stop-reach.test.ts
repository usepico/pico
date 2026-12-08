import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  Action,
  NotDescendant,
  Plugin,
  Sessions,
  type SessionId,
  Transcript,
} from "@pico/plugin-api";
import { input, sessionId } from "../test/fixtures.ts";
import { probe } from "../test/probe.ts";
import {
  call,
  linesOf,
  models,
  reply,
  scriptedBySession,
  transcriptOnce,
} from "../test/scripted.ts";

const parent = sessionId("P1");
const child = sessionId("C1");
const sibling = sessionId("C2");
const grandchild = sessionId("G1");
const other = sessionId("X1");
const missing = sessionId("Z9");

type Attempt = readonly ["interrupt" | "interrupt with children" | "delete", SessionId];

const attempt = ([verb, session]: Attempt) =>
  verb === "delete"
    ? Sessions.delete(session)
    : Sessions.interrupt(session, { children: verb === "interrupt with children" });

const Reach = Plugin.api("test/reach", {
  actions: {
    try: Action.command({
      description: "Try to interrupt or delete other sessions.",
      expose: "eager",
      output: Schema.Struct({}),
    }),
  },
});

const reach = (
  attempts: ReadonlyArray<Attempt>,
  outcomes: Deferred.Deferred<ReadonlyArray<NotDescendant | "done">>,
) =>
  Plugin.define(Reach, {
    setup: () =>
      Effect.succeed({
        try: {
          run: () =>
            Effect.forEach(attempts, (each) =>
              Effect.match(attempt(each), {
                onFailure: (error) => error,
                onSuccess: () => "done" as const,
              }),
            ).pipe(
              Effect.flatMap((all) => Deferred.succeed(outcomes, all)),
              Effect.as({}),
            ),
        },
      }),
  });

const running = [parent, sibling, other] as const;
const asked = ["input Print the report.", "run-start"];

describe("Sessions.interrupt and Sessions.delete", () => {
  it.effect(
    "from a run reach only its session's descendants and a missing session, fail with NotDescendant for any other session and leave it and its run as they were, and from outside a run reach any session",
    () =>
      Effect.gen(function* () {
        const outcomes = yield* Deferred.make<ReadonlyArray<NotDescendant | "done">>();
        const refused: ReadonlyArray<Attempt> = [
          ["interrupt", sibling],
          ["interrupt", parent],
          ["interrupt", other],
          ["interrupt with children", parent],
          ["delete", sibling],
          ["delete", parent],
          ["delete", other],
        ];
        const allowed: ReadonlyArray<Attempt> = [
          ["interrupt", missing],
          ["delete", missing],
          ["interrupt with children", grandchild],
          ["delete", grandchild],
        ];
        const stopped = new Set<SessionId>();
        const provider = scriptedBySession([
          [child, [reply(call("c1", "reach_try", {}))]],
          ...running.map(
            (session) =>
              [
                session,
                [Effect.onInterrupt(Effect.never, () => Effect.sync(() => stopped.add(session)))],
              ] as const,
          ),
        ]);
        const { tried, inRun, outside } = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: parent, cwd: "/work/P1" });
          yield* Sessions.create({ id: child, parent, cwd: "/work/C1" });
          yield* Sessions.create({ id: sibling, parent, cwd: "/work/C2" });
          yield* Sessions.create({ id: grandchild, parent: child, cwd: "/work/G1" });
          yield* Sessions.create({ id: other, cwd: "/work/X1" });
          for (const session of running) {
            yield* Sessions.send(session, input("N1", "Print the report."));
            yield* transcriptOnce(session, (entries) => linesOf(entries).includes("run-start"));
          }
          yield* Sessions.send(child, input("N1", "Stop the others."));
          const tried = yield* Deferred.await(outcomes);
          const state = Effect.gen(function* () {
            return {
              exists: yield* Effect.forEach(
                [parent, child, sibling, grandchild, other],
                (session) => Sessions.exists(session),
              ),
              runs: yield* Effect.forEach(running, (session) =>
                Effect.map(Transcript.read(session), linesOf),
              ),
              stopped: running.filter((session) => stopped.has(session)),
            };
          });
          const inRun = yield* state;
          yield* Sessions.interrupt(other);
          yield* Sessions.interrupt(parent, { children: true });
          yield* Sessions.delete(sibling);
          return { tried, inRun, outside: yield* state };
        }).pipe(
          Effect.provide(
            probe({ plugins: [provider, models(), reach([...refused, ...allowed], outcomes)] }),
          ),
        );
        expect(tried).toStrictEqual([
          ...refused.map(([, session]) => new NotDescendant({ session, caller: child })),
          ...allowed.map(() => "done"),
        ]);
        expect({ inRun, outside }).toStrictEqual({
          inRun: {
            exists: [true, true, true, false, true],
            runs: [asked, asked, asked],
            stopped: [],
          },
          outside: {
            exists: [true, true, false, false, true],
            runs: [[...asked, "run-end Interrupted"], [], [...asked, "run-end Interrupted"]],
            stopped: running,
          },
        });
      }),
  );
});
