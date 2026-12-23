import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import { Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { calls } from "@usepico/models/testing";
import { rewind } from "@usepico/rewind";
import { RewindApi } from "@usepico/rewind/api";
import {
  calling,
  create,
  inShanghai,
  invalidate,
  noticeIn,
  notice,
  read,
  render,
  resultIn,
  runsEnded,
  S1,
  S2,
  search,
  send,
  type Session,
  text,
  withLedger,
  write,
} from "../test/ledger.ts";

inShanghai();

const head = (shown: string) => `${shown} ledger_read {version} shows a version with its body.\n\n`;

const failureOf = <A, E extends { readonly message: string }, R>(call: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.result(call), (result) =>
    result._tag === "Failure" ? result.failure.message : "succeeded",
  );

describe("ledger_search", () => {
  it.effect(
    "finds each key's entry that the notice of the session's latest request shows, with when it was written, never a version a later one replaced, and nothing of a key once a request after its invalidation",
    () =>
      Effect.gen(function* () {
        const value = yield* withLedger(() =>
          Effect.gen(function* () {
            yield* create(S1);
            yield* TestClock.setTime(Date.parse("2026-12-22T07:40:12.345Z"));
            const status = { session: S1, key: "status/daemon" };
            yield* Actions.call(write, { ...status, summary: "daemon on abc" });
            yield* render();
            const abc = yield* Actions.call(search, { session: S1, query: "abc" });
            yield* TestClock.setTime(Date.parse("2026-12-22T08:02:00Z"));
            yield* Actions.call(write, { ...status, summary: "port 7788" });
            yield* Actions.call(write, { ...status, summary: "port 9000" });
            const beforeInvalidate = noticeIn((yield* render()).messages);
            const replaced = yield* Actions.call(search, { session: S1, query: "7788" });
            const current = (yield* Actions.call(search, { session: S1, query: "9000" })).text;
            const { version } = yield* Actions.call(invalidate, status);
            const afterInvalidate = noticeIn((yield* render()).messages);
            const invalidated = yield* Actions.call(search, { session: S1, query: "9000" });
            const tombstone = yield* failureOf(Actions.call(read, { session: S1, version }));
            yield* Actions.call(write, { ...status, summary: "port 9100" });
            yield* render();
            return {
              abc,
              replaced: replaced.total,
              current,
              beforeInvalidate,
              invalidated: { total: invalidated.total, text: invalidated.text },
              afterInvalidate,
              tombstone,
              rewritten: (yield* Actions.call(search, { session: S1, query: "port" })).text,
            };
          }),
        );
        expect(value).toStrictEqual({
          abc: {
            hits: [
              {
                key: "status/daemon",
                version: 1,
                session: S1,
                at: "2026-12-22T07:40:12.345Z",
                summary: "daemon on abc",
                body: false,
              },
            ],
            more: false,
            total: 1,
            text: `${head("Matches 1-1 of 1, best first.")}status/daemon #1 (2026-12-22T15:40:12+08:00): daemon on abc`,
          },
          replaced: 0,
          current: `${head("Matches 1-1 of 1, best first.")}status/daemon #3 (2026-12-22T16:02:00+08:00): port 9000`,
          beforeInvalidate: notice("status/daemon #3 (2026-12-22T16:02:00+08:00): port 9000"),
          invalidated: { total: 0, text: "No ledger entry matches." },
          afterInvalidate: undefined,
          tombstone: "ledger version 4 invalidated status/daemon and holds no text",
          rewritten: `${head("Matches 1-1 of 1, best first.")}status/daemon #5 (2026-12-22T16:02:00+08:00): port 9100`,
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "finds the current entries of another session, which ledger_read reads and names that session of, and an entry whose body alone holds the words",
    () =>
      Effect.gen(function* () {
        const value = yield* withLedger(() =>
          Effect.gen(function* () {
            yield* create(S1);
            yield* create(S2);
            yield* TestClock.setTime(Date.parse("2026-12-20T01:15:00Z"));
            const { version } = yield* Actions.call(write, {
              session: S2,
              key: "setup/daemon",
              summary: "needs PICO_HOME",
              body: "export PICO_HOME\n\n  before start",
            });
            yield* Actions.call(write, {
              session: S1,
              key: "notes/db",
              summary: "schema notes",
              body: "the schema keeps one table per plugin; run migration 0002 first",
            });
            const status = { key: "status/daemon", summary: "daemon on abc" };
            yield* Actions.call(write, { session: S2, ...status });
            yield* Actions.call(write, { session: S1, ...status });
            yield* Actions.call(write, { session: S1, key: status.key, summary: "daemon on def" });
            yield* render(S1);
            yield* render(S2);
            const hits = (query: string) =>
              Effect.map(Actions.call(search, { session: S1, query }), (found) =>
                found.hits.map((hit) => `${hit.key} #${hit.version} ${hit.session}`),
              );
            return {
              other: (yield* Actions.call(search, { session: S1, query: "PICO_HOME" })).text,
              read: yield* Actions.call(read, { session: S1, version }),
              inBody: (yield* Actions.call(search, { session: S1, query: "migration" })).text,
              abc: yield* hits("abc"),
              def: yield* hits("def"),
            };
          }),
        );
        expect(value).toStrictEqual({
          other: `${head("Matches 1-1 of 1, best first.")}setup/daemon #1 (session ${S2}, 2026-12-20T09:15:00+08:00): needs PICO_HOME [body]`,
          read: {
            key: "setup/daemon",
            summary: "needs PICO_HOME",
            body: "export PICO_HOME\n\n  before start",
            session: S2,
          },
          inBody: `${head("Matches 1-1 of 1, best first.")}notes/db #2 (2026-12-20T09:15:00+08:00): schema notes [body]`,
          abc: [`status/daemon #3 ${S2}`],
          def: [`status/daemon #5 ${S1}`],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows an entry of the asking session in the line its ledger notice shows, and an entry of another session in that line with the session before the time, and neither tells a time as an age or a count of runs",
    () =>
      Effect.gen(function* () {
        const value = yield* withLedger(({ answer }) =>
          Effect.gen(function* () {
            yield* create(S1);
            yield* create(S2);
            yield* TestClock.setTime(Date.parse("2026-12-20T01:15:00Z"));
            yield* Actions.call(write, {
              session: S2,
              key: "setup/daemon",
              summary: "needs PICO_HOME",
              body: "export PICO_HOME before start",
            });
            yield* render(S2);
            yield* Actions.call(write, {
              session: S1,
              key: "notes/db",
              summary: "needs a migration",
              body: "run migration 0002 first",
            });
            yield* TestClock.setTime(Date.parse("2026-12-22T04:15:00Z"));
            yield* send("U1");
            yield* answer(text("noted"));
            yield* runsEnded(1);
            yield* Actions.call(write, { session: S1, key: "notes/api", summary: "needs a token" });
            yield* send("U2");
            yield* answer(calling("ledger_search", { query: "needs" }));
            const { messages } = yield* answer(text("done"));
            const lines = (text: string | undefined) => text?.split("\n");
            const shown = [noticeIn(messages), resultIn(messages).text];
            return {
              notice: lines(shown[0])?.slice(1, -1),
              found: lines(shown[1])?.slice(2),
              other: lines(noticeIn((yield* render(S2)).messages))?.slice(1, -1),
              relative: shown.filter((text) => /\bago\b|\bruns?\b/u.test(text ?? "")),
            };
          }),
        );
        expect(value).toStrictEqual({
          notice: [
            "notes/api #3 (2026-12-22T12:15:00+08:00): needs a token",
            "notes/db #2 (2026-12-20T09:15:00+08:00): needs a migration [body]",
          ],
          found: [
            "notes/api #3 (2026-12-22T12:15:00+08:00): needs a token",
            "notes/db #2 (2026-12-20T09:15:00+08:00): needs a migration [body]",
            `setup/daemon #1 (session ${S2}, 2026-12-20T09:15:00+08:00): needs PICO_HOME [body]`,
          ],
          other: ["setup/daemon #1 (2026-12-20T09:15:00+08:00): needs PICO_HOME [body]"],
          relative: [],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "matches every word of the query, a word as the start of longer words, Chinese from one character up as written, and no operator",
    () =>
      Effect.gen(function* () {
        const value = yield* withLedger(() =>
          Effect.gen(function* () {
            yield* create(S1);
            yield* Actions.call(write, {
              session: S1,
              key: "status/port",
              summary: "守护进程端口 7788",
            });
            yield* Actions.call(write, {
              session: S1,
              key: "status/compactions",
              summary: "compactions run at 75%",
            });
            yield* render();
            const total = (query: string) =>
              Effect.map(Actions.call(search, { session: S1, query }), (found) => found.total);
            return {
              word: yield* total("端口"),
              character: yield* total("端"),
              reversed: yield* total("口端"),
              prefix: yield* total("compaction"),
              every: yield* total("compaction 7788"),
              key: yield* total("status port"),
              operator: yield* total("compaction OR 7788"),
              symbols: yield* total('"*-'),
            };
          }),
        );
        expect(value).toStrictEqual({
          word: 1,
          character: 1,
          reversed: 0,
          prefix: 1,
          every: 0,
          key: 1,
          operator: 0,
          symbols: 0,
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "puts the version that holds the words more often first, pages with limit and offset, and says when nothing matches",
    () =>
      Effect.gen(function* () {
        const value = yield* withLedger(() =>
          Effect.gen(function* () {
            yield* create(S1);
            yield* TestClock.setTime(Date.parse("2026-12-22T07:40:00Z"));
            yield* Actions.call(write, { session: S1, key: "a", summary: "port port port" });
            yield* Actions.call(write, { session: S1, key: "b", summary: "the daemon port" });
            yield* render();
            const found = (input: { query: string; limit?: number; offset?: number }) =>
              Actions.call(search, { session: S1, ...input });
            const first = yield* found({ query: "port", limit: 1 });
            return {
              ranked: (yield* found({ query: "port" })).hits.map(({ key }) => key),
              first: { more: first.more, text: first.text },
              second: (yield* found({ query: "port", limit: 1, offset: 1 })).text,
              past: yield* found({ query: "port", offset: 2 }),
              none: yield* found({ query: "osprey" }),
            };
          }),
        );
        expect(value).toStrictEqual({
          ranked: ["a", "b"],
          first: {
            more: true,
            text: `${head("Matches 1-1 of 2, best first. offset: 1 shows the next ones.")}a #1 (2026-12-22T15:40:00+08:00): port port port`,
          },
          second: `${head("Matches 2-2 of 2, best first.")}b #2 (2026-12-22T15:40:00+08:00): the daemon port`,
          past: {
            hits: [],
            more: false,
            total: 2,
            text: "No match after the first 2; there are 2.",
          },
          none: { hits: [], more: false, total: 0, text: "No ledger entry matches." },
        });
      }).pipe(Effect.scoped),
  );

  it.effect("answers 8 matches unless limit says otherwise", () =>
    Effect.gen(function* () {
      const value = yield* withLedger(() =>
        Effect.gen(function* () {
          yield* create(S1);
          for (let at = 1; at <= 9; at++)
            yield* Actions.call(write, { session: S1, key: `k${at}`, summary: "port" });
          yield* render();
          const { hits, more, total } = yield* Actions.call(search, {
            session: S1,
            query: "port",
          });
          return { hits: hits.length, more, total };
        }),
      );
      expect(value).toStrictEqual({ hits: 8, more: true, total: 9 });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "refuses as invalid a limit below 1 or above 50, a negative offset, and a limit or offset that is not a whole number; takes a limit of 50",
    () =>
      Effect.gen(function* () {
        const value = yield* withLedger(() =>
          Effect.gen(function* () {
            yield* create(S1);
            const at = (input: { limit?: number; offset?: number }) =>
              Effect.map(
                Effect.result(Actions.call(search, { session: S1, query: "port", ...input })),
                (result) => (result._tag === "Failure" ? result.failure.reason._tag : "succeeded"),
              );
            return [
              yield* at({ limit: 0 }),
              yield* at({ limit: 51 }),
              yield* at({ offset: -1 }),
              yield* at({ limit: 1.5 }),
              yield* at({ offset: 0.5 }),
              yield* at({ limit: 50 }),
            ];
          }),
        );
        expect(value).toStrictEqual([
          "Invalid",
          "Invalid",
          "Invalid",
          "Invalid",
          "Invalid",
          "succeeded",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "finds an entry that the notice leaves out to stay within 8 KB, in the line the notice would show",
    () =>
      Effect.gen(function* () {
        const pad = "pad ".repeat(240).trimEnd();
        const value = yield* withLedger(() =>
          Effect.gen(function* () {
            yield* create(S1);
            yield* Actions.call(write, { session: S1, key: "k/1", summary: `osprey ${pad}` });
            for (let at = 2; at <= 9; at++)
              yield* Actions.call(write, { session: S1, key: `k/${at}`, summary: `filler ${pad}` });
            const shown = noticeIn((yield* render()).messages);
            return {
              left: shown?.includes("osprey"),
              found: (yield* Actions.call(search, { session: S1, query: "osprey" })).text,
            };
          }),
        );
        expect(value).toStrictEqual({
          left: false,
          found: `${head("Matches 1-1 of 1, best first.")}k/1 #1 (1970-01-01T08:00:00+08:00): osprey ${pad}`,
        });
      }).pipe(Effect.scoped),
  );

  it.effect("is an eager tool that answers the model with its text", () =>
    Effect.gen(function* () {
      const value = yield* withLedger(({ answer }) =>
        Effect.gen(function* () {
          yield* create(S1);
          yield* Actions.call(write, { session: S1, key: "status/daemon", summary: "abc" });
          yield* send("U1");
          yield* answer(calling("ledger_search", { query: "osprey" }));
          return resultIn((yield* answer(text("none"))).messages);
        }),
      );
      expect(value).toStrictEqual({ failed: false, text: "No ledger entry matches." });
    }).pipe(Effect.scoped),
  );
});

// Runs 1 and 2 of session write port 7788 and then port 9000 to status/daemon, and session rewinds
// to before run 2's input.
const rewoundPort = (answer: Session["answer"], session = S1) =>
  Effect.flatMap(twoPorts(answer, session), (second) =>
    Actions.call(RewindApi.actions.to, { session, input: second }),
  );

// Runs 1 and 2 of session write port 7788 and then port 9000 to status/daemon; answers run 2's input.
const twoPorts = (answer: Session["answer"], session = S1) =>
  Effect.gen(function* () {
    yield* send("U1", session);
    yield* answer(calling("ledger_write", { key: "status/daemon", summary: "port 7788" }));
    yield* answer(text("noted"));
    yield* runsEnded(1, session);
    const second = yield* send("U2", session);
    yield* answer(calling("ledger_write", { key: "status/daemon", summary: "port 9000" }));
    yield* answer(text("noted"));
    yield* runsEnded(2, session);
    return second;
  });

const lastLine = (text: string | undefined) => text?.split("\n").at(-1);

describe("ledger_search after a rewind", () => {
  it.effect(
    "finds the entry the notice shows once the version that replaced it is rewound, in the notice's line, and not the rewound version",
    () =>
      Effect.gen(function* () {
        const value = yield* withLedger(
          ({ answer }) =>
            Effect.gen(function* () {
              yield* create(S1);
              yield* rewoundPort(answer);
              yield* send("U3");
              yield* answer(calls("ledger_search", { query: "7788" }, "call_search_1"));
              const first = yield* answer(
                calls("ledger_search", { query: "9000" }, "call_search_2"),
              );
              const second = yield* answer(text("done"));
              return {
                notice: noticeIn(first.messages),
                old: resultIn(first.messages).text,
                rewound: resultIn(second.messages).text,
              };
            }),
          { plugins: [["rewind", rewind]] },
        );
        expect(value).toStrictEqual({
          notice: notice("status/daemon #1 (1970-01-01T08:00:00+08:00): port 7788"),
          old: `${head("Matches 1-1 of 1, best first.")}status/daemon #1 (1970-01-01T08:00:00+08:00): port 7788`,
          rewound: "No ledger entry matches.",
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows an entry of the asking session in its notice line after a rewind of a later run",
    () =>
      Effect.gen(function* () {
        const value = yield* withLedger(
          ({ answer }) =>
            Effect.gen(function* () {
              yield* create(S1);
              yield* send("U1");
              yield* answer(calling("ledger_write", { key: "status/daemon", summary: "abc" }));
              yield* answer(text("noted"));
              yield* runsEnded(1);
              const second = yield* send("U2");
              yield* answer(text("ok"));
              yield* runsEnded(2);
              yield* Actions.call(RewindApi.actions.to, { session: S1, input: second });
              yield* send("U3");
              yield* answer(calling("ledger_search", { query: "abc" }));
              const { messages } = yield* answer(text("done"));
              const noticed = noticeIn(messages)?.split("\n")[1];
              const found = lastLine(resultIn(messages).text);
              return { noticed, same: found === noticed };
            }),
          { plugins: [["rewind", rewind]] },
        );
        expect(value).toStrictEqual({
          noticed: "status/daemon #1 (1970-01-01T08:00:00+08:00): abc",
          same: true,
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "finds in another session the entry that session's latest request showed after its rewind, in that session's notice line with the session before the time",
    () =>
      Effect.gen(function* () {
        const value = yield* withLedger(
          ({ answer }) =>
            Effect.gen(function* () {
              yield* create(S1);
              yield* create(S2);
              yield* rewoundPort(answer);
              yield* send("U3");
              yield* answer(calling("ledger_search", { query: "7788" }));
              const { messages } = yield* answer(text("ok"));
              yield* runsEnded(3);
              const noticed = noticeIn(messages)?.split("\n")[1];
              const other = yield* Actions.call(search, { session: S2, query: "7788" });
              return {
                noticed,
                own: lastLine(resultIn(messages).text) === noticed,
                other: other.text,
                inserted: lastLine(other.text) === noticed?.replace(" (", ` (session ${S1}, `),
                rewound: yield* Effect.map(
                  Actions.call(search, { session: S2, query: "9000" }),
                  ({ hits, total }) => ({ hits, total }),
                ),
              };
            }),
          { plugins: [["rewind", rewind]] },
        );
        expect(value).toStrictEqual({
          noticed: "status/daemon #1 (1970-01-01T08:00:00+08:00): port 7788",
          own: true,
          other: `${head("Matches 1-1 of 1, best first.")}status/daemon #1 (session ${S1}, 1970-01-01T08:00:00+08:00): port 7788`,
          inserted: true,
          rewound: { hits: [], total: 0 },
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps what the newest request showed when a render that began before the rewind ends after that request",
    () =>
      Effect.gen(function* () {
        const held = yield* Ref.make<
          | { readonly entered: Deferred.Deferred<void>; readonly release: Deferred.Deferred<void> }
          | undefined
        >(undefined);
        const holding = Hooks.on(
          LoopApi.hooks.request,
          (request) =>
            Effect.gen(function* () {
              const gate = yield* Ref.getAndSet(held, undefined);
              if (gate !== undefined) {
                yield* Deferred.succeed(gate.entered, undefined);
                yield* Deferred.await(gate.release);
              }
              return request;
            }),
          { stage: "init" },
        );
        const value = yield* withLedger(
          ({ answer }) =>
            Effect.gen(function* () {
              yield* create(S1);
              const second = yield* twoPorts(answer);
              const gate = {
                entered: yield* Deferred.make<void>(),
                release: yield* Deferred.make<void>(),
              };
              yield* Ref.set(held, gate);
              const older = yield* Effect.forkChild(render());
              yield* Deferred.await(gate.entered);
              yield* Actions.call(RewindApi.actions.to, { session: S1, input: second });
              yield* send("U3");
              const newer = yield* answer(text("ok"));
              yield* runsEnded(3);
              yield* Deferred.succeed(gate.release, undefined);
              yield* Fiber.join(older);
              return {
                notice: noticeIn(newer.messages),
                old: (yield* Actions.call(search, { session: S1, query: "7788" })).text,
                rewound: (yield* Actions.call(search, { session: S1, query: "9000" })).total,
              };
            }),
          { plugins: [["rewind", rewind]], handlers: holding },
        );
        expect(value).toStrictEqual({
          notice: notice("status/daemon #1 (1970-01-01T08:00:00+08:00): port 7788"),
          old: `${head("Matches 1-1 of 1, best first.")}status/daemon #1 (1970-01-01T08:00:00+08:00): port 7788`,
          rewound: 0,
        });
      }).pipe(Effect.scoped),
  );
});
