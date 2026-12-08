import { describe, expect, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";
import { type Entry, Sessions, type SessionId, Transcript } from "@pico/plugin-api";
import { control } from "../test/control.ts";
import { input, sessionId, tempFile } from "../test/fixtures.ts";
import { probe, probeSharingSql } from "../test/probe.ts";
import {
  call,
  linesOf,
  models,
  reply,
  scriptedBySession,
  text,
  transcriptOnce,
} from "../test/scripted.ts";

const parent = sessionId("P1");
const child = sessionId("C1");
const sibling = sessionId("C2");
const grandchild = sessionId("G1");
const other = sessionId("X1");
const tree = [parent, child, sibling, grandchild] as const;

const closed = (entries: ReadonlyArray<Entry>) => linesOf(entries).includes("run-end Interrupted");
const started = (entries: ReadonlyArray<Entry>) => linesOf(entries).includes("run-start");

const makeTree = Effect.gen(function* () {
  yield* Sessions.create({ id: parent, cwd: "/work/P1" });
  yield* Sessions.create({ id: child, parent, cwd: "/work/C1" });
  yield* Sessions.create({ id: sibling, parent, cwd: "/work/C2" });
  yield* Sessions.create({ id: grandchild, parent: child, cwd: "/work/G1" });
  yield* Sessions.create({ id: other, cwd: "/work/X1" });
});

const linesBy = (sessions: ReadonlyArray<SessionId>) =>
  Effect.forEach(sessions, (session) => Effect.map(Transcript.read(session), linesOf));

const asked = ["input Print the report.", "run-start"];
const interrupted = [...asked, "run-end Interrupted"];

describe("Sessions.interrupt", () => {
  it.effect(
    "stops only the session it names, and with children also closes every descendant's run, waits for their fibers, and lets none of them write after it commits",
    () =>
      Effect.gen(function* () {
        const release = yield* Deferred.make<void>();
        const calling = yield* Effect.forEach([...tree, other], (session) =>
          Effect.map(Deferred.make<void>(), (deferred) => [session, deferred] as const),
        );
        const provider = scriptedBySession(
          calling.map(([session, deferred]) => [
            session,
            [
              Effect.uninterruptible(
                Deferred.succeed(deferred, undefined).pipe(
                  Effect.andThen(Deferred.await(release)),
                  Effect.as(reply(text("Late."))),
                ),
              ),
            ],
          ]),
        );
        const outcome = yield* Effect.gen(function* () {
          yield* makeTree;
          for (const session of [...tree, other])
            yield* Sessions.send(session, input("N1", "Print the report."));
          yield* Effect.forEach(calling, ([, deferred]) => Deferred.await(deferred));
          const one = yield* Effect.forkChild(Sessions.interrupt(child));
          yield* transcriptOnce(child, closed);
          const afterOne = yield* linesBy([parent, sibling, grandchild]);
          const all = yield* Effect.forkChild(Sessions.interrupt(parent, { children: true }));
          yield* transcriptOnce(parent, closed);
          const afterAll = yield* linesBy([...tree, other]);
          const waited = [one.pollUnsafe() === undefined, all.pollUnsafe() === undefined];
          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(one);
          yield* Fiber.join(all);
          yield* transcriptOnce(other, (entries) => linesOf(entries).includes("run-end Done"));
          return { afterOne, afterAll, waited, end: yield* linesBy([...tree, other]) };
        }).pipe(Effect.provide(probe({ plugins: [provider, models()] })));
        expect(outcome).toStrictEqual({
          afterOne: [asked, asked, asked],
          afterAll: [interrupted, interrupted, interrupted, interrupted, asked],
          waited: [true, true],
          end: [
            interrupted,
            interrupted,
            interrupted,
            interrupted,
            [...asked, "Reply Late.", "run-end Done"],
          ],
        });
      }),
  );

  it.effect(
    "with children closes no run of the subtree when the write for one descendant fails, and a later interrupt closes them all and stops each run's model call before it returns",
    () =>
      Effect.gen(function* () {
        const database = yield* tempFile;
        const stopped = new Set<SessionId>();
        const provider = scriptedBySession(
          tree.map((session) => [
            session,
            [Effect.onInterrupt(Effect.never, () => Effect.sync(() => stopped.add(session)))],
          ]),
        );
        const outcome = yield* Effect.gen(function* () {
          yield* makeTree;
          for (const session of tree)
            yield* Sessions.send(session, input("N1", "Print the report."));
          for (const session of tree) yield* transcriptOnce(session, started);
          const raw = new Database(database);
          raw.run(`
            CREATE TRIGGER no_run_end BEFORE INSERT ON entries
            WHEN NEW.kind = 'run-end' AND NEW.session_id = '${grandchild}'
            BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END
          `);
          const failed = yield* Effect.exit(Sessions.interrupt(parent, { children: true }));
          const kept = yield* linesBy(tree);
          raw.run("DROP TRIGGER no_run_end");
          raw.close();
          const stoppedBefore = [...stopped];
          yield* Sessions.interrupt(parent, { children: true });
          return {
            failed: Exit.isFailure(failed),
            kept,
            stoppedBefore,
            stoppedAfter: tree.filter((session) => stopped.has(session)),
            closed: yield* linesBy(tree),
          };
        }).pipe(Effect.provide(probe({ database, plugins: [provider, models()] })));
        expect(outcome).toStrictEqual({
          failed: true,
          kept: [asked, asked, asked, asked],
          stoppedBefore: [],
          stoppedAfter: tree,
          closed: [interrupted, interrupted, interrupted, interrupted],
        });
      }),
  );

  it.effect(
    "with children commits every closure of the subtree at once, so a reader on another connection that gets pico.db the first time the interrupt lets it go sees every run closed",
    () =>
      Effect.gen(function* () {
        const database = yield* tempFile;
        const provider = scriptedBySession(tree.map((session) => [session, [Effect.never]]));
        const seen = yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* makeTree;
          for (const session of tree)
            yield* Sessions.send(session, input("N1", "Print the report."));
          for (const session of tree) yield* transcriptOnce(session, started);
          const raw = new Database(database, { readonly: true });
          const runs = () =>
            tree.map((session) =>
              raw
                .query<{ kind: string }, [string]>(
                  "SELECT kind FROM entries WHERE session_id = ? AND kind IN ('run-start', 'run-end') ORDER BY seq DESC LIMIT 1",
                )
                .get(session)?.kind === "run-end"
                ? "closed"
                : "open",
            );
          const holding = yield* Deferred.make<void>();
          const hold = yield* Deferred.make<void>();
          const holder = yield* Effect.forkChild(
            sql.withTransaction(
              Deferred.succeed(holding, undefined).pipe(Effect.andThen(Deferred.await(hold))),
            ),
          );
          yield* Deferred.await(holding);
          const before = runs();
          const stopping = yield* Effect.forkChild(Sessions.interrupt(parent, { children: true }), {
            startImmediately: true,
          });
          const reader = yield* Effect.forkChild(sql.withTransaction(Effect.sync(runs)), {
            startImmediately: true,
          });
          yield* Deferred.succeed(hold, undefined);
          yield* Fiber.join(holder);
          const during = yield* Fiber.join(reader);
          yield* Fiber.join(stopping);
          raw.close();
          return { before, during };
        }).pipe(Effect.provide(probeSharingSql({ database, plugins: [provider, models()] })));
        expect(seen).toStrictEqual({
          before: ["open", "open", "open", "open"],
          during: ["closed", "closed", "closed", "closed"],
        });
      }),
  );

  it.effect(
    "with children lets a reader on another connection see every run of the subtree open until the interrupt commits, when it reads before each run-end the interrupt writes",
    () =>
      Effect.gen(function* () {
        const database = yield* tempFile;
        const provider = scriptedBySession(tree.map((session) => [session, [Effect.never]]));
        const seen = yield* Effect.gen(function* () {
          yield* makeTree;
          for (const session of tree)
            yield* Sessions.send(session, input("N1", "Print the report."));
          for (const session of tree) yield* transcriptOnce(session, started);
          const raw = new Database(database, { readonly: true });
          const runs = () =>
            tree.map((session) =>
              raw
                .query<{ kind: string }, [string]>(
                  "SELECT kind FROM entries WHERE session_id = ? AND kind IN ('run-start', 'run-end') ORDER BY seq DESC LIMIT 1",
                )
                .get(session)?.kind === "run-end"
                ? "closed"
                : "open",
            );
          const beforeEachRunEnd: Array<ReadonlyArray<string>> = [];
          const readBeforeRunEnds: Statement.Transformer = (statement) =>
            Effect.sync(() => {
              const [query, params] = statement.compile();
              if (query.includes("INSERT INTO entries") && params.includes("run-end"))
                beforeEachRunEnd.push(runs());
              return statement;
            });
          yield* Sessions.interrupt(parent, { children: true }).pipe(
            Effect.provideService(Statement.CurrentTransformer, readBeforeRunEnds),
          );
          const after = runs();
          raw.close();
          return { beforeEachRunEnd, after };
        }).pipe(Effect.provide(probe({ database, plugins: [provider, models()] })));
        expect(seen).toStrictEqual({
          beforeEachRunEnd: tree.map(() => ["open", "open", "open", "open"]),
          after: ["closed", "closed", "closed", "closed"],
        });
      }),
  );

  it.effect(
    "with children, called by an action in the run it targets, returns and closes that run and its descendants' runs but not its parent's",
    () =>
      Effect.gen(function* () {
        const returned = yield* Deferred.make<void>();
        const provider = scriptedBySession([
          [
            child,
            [
              Effect.as(
                transcriptOnce(grandchild, started),
                reply(call("c1", "control_interrupt", { session: child, children: true })),
              ),
            ],
          ],
        ]);
        const stopper = control(() => Deferred.succeed(returned, undefined));
        const lines = yield* Effect.gen(function* () {
          yield* makeTree;
          yield* Sessions.send(parent, input("N1", "Print the report."));
          yield* Sessions.send(grandchild, input("N1", "Print the report."));
          yield* Sessions.send(child, input("N2", "Stop yourself and your helper."));
          yield* Deferred.await(returned);
          yield* transcriptOnce(grandchild, closed);
          return yield* linesBy([parent, child, grandchild]);
        }).pipe(Effect.provide(probe({ plugins: [provider, models(), stopper] })));
        expect(lines).toStrictEqual([
          asked,
          [
            "input Stop yourself and your helper.",
            "run-start",
            "Reply c1:control_interrupt",
            "result c1 interrupted: the run ended before this call's result was written",
            "run-end Interrupted",
          ],
          interrupted,
        ]);
      }),
  );
});
