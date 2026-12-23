import { afterAll, beforeAll, describe, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { ToolCallId, ToolName } from "@usepico/models/api";
import {
  clockAt,
  create,
  failureOf,
  indexed,
  read,
  reply,
  S1,
  S2,
  S3,
  said,
  search,
  seqsOf,
  user,
  withHistory,
  write,
  writeAt,
} from "../test/history.ts";

beforeAll(() => {
  vi.stubEnv("TZ", "Asia/Shanghai");
});
afterAll(() => {
  vi.unstubAllEnvs();
});

const newest = (input: Omit<Parameters<typeof search>[0], "query">) =>
  Effect.map(search({ query: "wren", order: "newest", limit: 50, ...input }), seqsOf);

describe("pico/history/search filters", () => {
  it.effect(
    "keeps the matches of a role, of senders, from since up to until in the daemon's time zone, in or out of sessions, and pages with limit and offset",
    () =>
      withHistory(
        Effect.gen(function* () {
          for (const session of [S1, S2, S3]) yield* create(session);
          const [m1, m2] = yield* writeAt(S1, [
            ["2026-12-16T10:00:00+08:00", user("wren alpha")],
            ["2026-12-17T09:00:00+08:00", said("wren beta")],
          ]);
          const [m3, m4] = yield* writeAt(S2, [
            ["2026-12-17T23:30:00+08:00", user("wren gamma", "acme/notes")],
            ["2026-12-18T00:00:00+08:00", said("wren delta")],
          ]);
          const [m5] = yield* writeAt(S3, [["2026-12-18T12:00:00.5+08:00", user("wren epsilon")]]);
          yield* indexed(S3, m5);
          expect(yield* newest({})).toEqual([m5, m4, m3, m2, m1]);
          expect(yield* newest({ role: "user" })).toEqual([m5, m3, m1]);
          expect(yield* newest({ role: "assistant" })).toEqual([m4, m2]);
          expect(yield* newest({ from: ["acme/notes"] })).toEqual([m3]);
          expect(yield* newest({ from: ["pico/server", "acme/notes"] })).toEqual([m5, m3, m1]);
          expect(yield* newest({ from: ["acme/notes"], role: "assistant" })).toEqual([]);
          expect(yield* newest({ since: "2026-12-17", until: "2026-12-18" })).toEqual([m3, m2]);
          expect(yield* newest({ since: "2026-12-18T00:00" })).toEqual([m5, m4]);
          expect(yield* newest({ since: "2026-12-17T15:00:00Z" })).toEqual([m5, m4, m3]);
          expect(yield* newest({ since: "2026-12-17T07:00:00-08:00" })).toEqual([m5, m4, m3]);
          expect(yield* newest({ until: "2026-12-17T06:30:00.5+05:30" })).toEqual([m2, m1]);
          expect(yield* newest({ until: "2026-12-17T06:30+05:30" })).toEqual([m1]);
          expect(yield* newest({ until: "2026-12-17T09:00:00.001+08:00" })).toEqual([m2, m1]);
          expect(yield* newest({ since: "2026-12-17T01:00:00.000000Z" })).toEqual([m5, m4, m3, m2]);
          expect(yield* newest({ since: "2026-12-17T01:00:00.000001Z" })).toEqual([m5, m4, m3]);
          expect(yield* newest({ until: "2026-12-17T01:00:00.000001Z" })).toEqual([m2, m1]);
          expect(yield* newest({ since: "2026-12-18T12:00:00.6+08:00" })).toEqual([]);
          expect(yield* newest({ until: "2026-12-18T12:00:00.5+08:00" })).toEqual([m4, m3, m2, m1]);
          expect(yield* newest({ sessions: [S1, S2] })).toEqual([m4, m3, m2, m1]);
          expect(yield* newest({ exceptSessions: [S2] })).toEqual([m5, m2, m1]);
          expect(yield* search({ query: "wren", sessions: ["not-a-session"] })).toEqual({
            hits: [],
            more: false,
            total: 0,
            text: "No match.",
          });
          expect(yield* newest({ sessions: ["not-a-session", S1] })).toEqual([m2, m1]);
          expect(yield* newest({ exceptSessions: ["not-a-session"] })).toEqual([
            m5,
            m4,
            m3,
            m2,
            m1,
          ]);
          const first = yield* search({ query: "wren", order: "newest", limit: 2 });
          expect({ seqs: seqsOf(first), more: first.more }).toEqual({ seqs: [m5, m4], more: true });
          expect(first.text.split("\n")[0]).toBe(
            "Matches 1-2 of 5, newest first. offset: 2 shows the next ones. history_read {session, around: seq} shows a match in its conversation.",
          );
          const last = yield* search({ query: "wren", order: "newest", limit: 2, offset: 4 });
          expect({ seqs: seqsOf(last), more: last.more }).toEqual({ seqs: [m1], more: false });
          const past = yield* search({ query: "wren", offset: 9 });
          expect(past).toEqual({
            hits: [],
            more: false,
            total: 5,
            text: "No match after the first 9; there are 5.",
          });
          const invalid = yield* Effect.exit(search({ query: "wren", since: "2026-02-30" }));
          expect(Exit.isFailure(invalid)).toBe(true);
        }),
      ),
  );

  it.effect(
    "takes the time a match's heading shows as since and keeps that match, though the heading leaves out its milliseconds",
    () =>
      withHistory(
        Effect.gen(function* () {
          yield* create(S1);
          const [before, shown] = yield* writeAt(S1, [
            ["2026-12-18T01:14:04.900Z", user("wren early")],
            ["2026-12-18T01:14:05.250Z", user("wren shown")],
          ]);
          yield* indexed(S1, shown);
          const found = yield* search({ query: "shown" });
          const heading = found.text.split("\n")[2] ?? "";
          const time = heading.split(" ")[2] ?? "";
          expect(time).toBe("2026-12-18T09:14:05+08:00");
          expect(yield* newest({})).toEqual([shown, before]);
          expect(yield* newest({ since: time })).toEqual([shown]);
        }),
      ),
  );

  it.effect(
    "search and read headings show the second of a message's own instant in a time zone whose offset then had seconds",
    () =>
      withHistory(
        Effect.gen(function* () {
          yield* create(S1);
          const [seq] = yield* writeAt(S1, [["1900-01-01T00:00:00.250Z", user("wren of 1900")]]);
          yield* indexed(S1, seq);
          const shown = `#${seq} 1900-01-01T08:05:43+08:06 user from pico/server`;
          expect((yield* search({ query: "wren" })).text.split("\n")[2]).toBe(`${S1} ${shown}`);
          expect((yield* read({ session: S1 })).text.split("\n")[2]).toBe(shown);
        }),
      ),
  );

  it.effect(
    "search answers the best match first and 8 matches, read 20 messages, unless limit says otherwise, and search says how many match, as its text shows",
    () =>
      withHistory(
        Effect.gen(function* () {
          yield* create(S1);
          const seqs = yield* write(S1, [
            user("wren wren wren"),
            ...Array.from({ length: 23 }, (_, i) => user(`wren ${i}`)),
            user("finch 1"),
            said("finch 2"),
          ]);
          const last = seqs.at(-1);
          if (last === undefined) return yield* Effect.die("nothing was written");
          yield* indexed(S1, last);
          const found = yield* search({ query: "wren" });
          expect({
            first: seqsOf(found)[0],
            hits: found.hits.length,
            more: found.more,
            total: found.total,
            text: found.text.split("\n")[0],
          }).toEqual({
            first: seqs[0],
            hits: 8,
            more: true,
            total: 24,
            text: "Matches 1-8 of 24, best first. offset: 8 shows the next ones. history_read {session, around: seq} shows a match in its conversation.",
          });
          const shown = yield* read({ session: S1 });
          expect({ messages: shown.messages.length, more: shown.more }).toEqual({
            messages: 20,
            more: true,
          });
        }),
      ),
  );
});

describe("pico/history/read", () => {
  const conversation = [
    user("u1"),
    said("a1"),
    reply([{ type: "call", id: ToolCallId.make("c1"), name: ToolName.make("lpq"), input: {} }]),
    said("a2"),
    user("u2"),
    said("a3"),
    user("u3"),
    reply([
      { type: "text", text: "a4" },
      { type: "text", text: "a5" },
    ]),
    user("u4", "acme/notes"),
  ] as const;

  it.effect(
    "reads the newest first by default, pages after and before a seq, keeps a role and senders, reads window messages that pass the filters on each side of around and the message at around whatever its role, and fails for a string that names no session",
    () =>
      withHistory(
        Effect.gen(function* () {
          yield* create(S1);
          yield* clockAt("2026-12-18T09:00:00+08:00");
          const [r1, r2, r3, r4, r5, r6, r7, r8, r9] = yield* write(S1, conversation);
          yield* indexed(S1, r9);
          const shown = (input: Omit<Parameters<typeof read>[0], "session">) =>
            Effect.map(read({ session: S1, ...input }), ({ messages, more, text }) => ({
              seqs: messages.map(({ seq }) => seq),
              more,
              first: text.split("\n")[0],
            }));
          expect(yield* shown({})).toEqual({
            seqs: [r9, r8, r7, r6, r5, r4, r2, r1],
            more: false,
            first: "8 messages, newest first.",
          });
          expect(yield* shown({ limit: 3 })).toEqual({
            seqs: [r9, r8, r7],
            more: true,
            first: `3 messages, newest first. before: ${r7} with order: desc reads further back.`,
          });
          expect((yield* shown({ before: r7, order: "desc", limit: 3 })).seqs).toEqual([
            r6,
            r5,
            r4,
          ]);
          expect(yield* shown({ before: r4, limit: 2 })).toMatchObject({
            seqs: [r1, r2],
            more: false,
          });
          expect(yield* shown({ after: r2, limit: 3 })).toEqual({
            seqs: [r4, r5, r6],
            more: true,
            first: `3 messages, oldest first. after: ${r6} reads on.`,
          });
          expect(yield* shown({ after: r2, before: r6 })).toEqual({
            seqs: [r4, r5],
            more: false,
            first: "2 messages, oldest first.",
          });
          expect((yield* shown({ role: "user", from: ["acme/notes"] })).seqs).toEqual([r9]);
          expect((yield* shown({ role: "assistant", order: "asc", limit: 2 })).seqs).toEqual([
            r2,
            r4,
          ]);
          expect(yield* shown({ around: r6, role: "user", window: 1 })).toEqual({
            seqs: [r5, r6, r7],
            more: true,
            first: `3 messages around #${r6}. More lie beyond them; a larger window, after or before shows them.`,
          });
          expect(yield* shown({ around: r4, role: "user", window: 2 })).toEqual({
            seqs: [r1, r4, r5, r7],
            more: true,
            first: `4 messages around #${r4}. More lie beyond them; a larger window, after or before shows them.`,
          });
          expect(yield* shown({ around: r1, from: ["acme/notes"], window: 5 })).toEqual({
            seqs: [r1, r9],
            more: false,
            first: `2 messages around #${r1}.`,
          });
          expect((yield* shown({ around: r9, window: 1 })).more).toBe(true);
          expect((yield* read({ session: S1, around: r8, window: 0 })).messages[0]?.text).toBe(
            "a4\na5",
          );
          expect((yield* shown({ around: r3, window: 1 })).seqs).toEqual([r2, r4]);
          expect((yield* shown({ around: r5 })).seqs).toEqual([r1, r2, r4, r5, r6, r7, r8]);
          for (const other of [
            { after: r2 },
            { before: r6 },
            { order: "asc" },
            { limit: 2 },
          ] as const)
            expect(yield* failureOf(read({ session: S1, around: r5, ...other }))).toBe(
              "around takes no after, before, order or limit",
            );
          expect(yield* failureOf(read({ session: S1, window: 2 }))).toBe(
            "window goes with around",
          );
          expect(yield* failureOf(read({ session: "not-a-session" }))).toBe(
            "no session has the id not-a-session",
          );
        }),
      ),
  );
});
