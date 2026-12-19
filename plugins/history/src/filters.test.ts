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
          const [m5] = yield* writeAt(S3, [["2026-12-18T12:00:00+08:00", user("wren epsilon")]]);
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
          expect(yield* newest({ until: "2026-12-17T09:00:00.001+08:00" })).toEqual([m2, m1]);
          expect(yield* newest({ since: "2026-12-17T01:00:00.000000Z" })).toEqual([m5, m4, m3, m2]);
          expect(yield* newest({ since: "2026-12-17T01:00:00.000001Z" })).toEqual([m5, m4, m3]);
          expect(yield* newest({ until: "2026-12-17T01:00:00.000001Z" })).toEqual([m2, m1]);
          expect(yield* newest({ sessions: [S1, S2] })).toEqual([m4, m3, m2, m1]);
          expect(yield* newest({ exceptSessions: [S2] })).toEqual([m5, m2, m1]);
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

  it.effect("puts the best match first by relevance, and the newest first with order newest", () =>
    withHistory(
      Effect.gen(function* () {
        yield* create(S1);
        const [dense, sparse] = yield* writeAt(S1, [
          ["2026-12-17T09:00:00+08:00", user("wren wren wren")],
          [
            "2026-12-18T09:00:00+08:00",
            user("a long note that names the wren once among many other words"),
          ],
        ]);
        yield* indexed(S1, sparse);
        expect(seqsOf(yield* search({ query: "wren" }))).toEqual([dense, sparse]);
        expect(seqsOf(yield* search({ query: "wren", order: "newest" }))).toEqual([sparse, dense]);
      }),
    ),
  );
});

describe("pico/history session ids", () => {
  it.effect(
    "takes any string: a read of one that names no session fails as not found, and in sessions or exceptSessions it matches nothing and leaves nothing out",
    () =>
      withHistory(
        Effect.gen(function* () {
          yield* create(S1);
          const [m1] = yield* write(S1, [user("wren alpha")]);
          yield* indexed(S1, m1);
          expect(yield* failureOf(read({ session: "not-a-session" }))).toBe(
            "no session has the id not-a-session",
          );
          const none = yield* search({ query: "wren", sessions: ["not-a-session"] });
          expect({ hits: none.hits, more: none.more, text: none.text }).toEqual({
            hits: [],
            more: false,
            text: "No match.",
          });
          expect(yield* newest({ sessions: ["not-a-session", S1] })).toEqual([m1]);
          expect(yield* newest({ exceptSessions: ["not-a-session"] })).toEqual([m1]);
        }),
      ),
  );
});

describe("pico/history defaults", () => {
  it.effect("search answers 8 matches and read 20 messages unless limit says otherwise", () =>
    withHistory(
      Effect.gen(function* () {
        yield* create(S1);
        const seqs = yield* write(
          S1,
          Array.from({ length: 25 }, (_, i) => user(`wren ${i}`)),
        );
        const last = seqs.at(-1);
        if (last === undefined) return yield* Effect.die("nothing was written");
        yield* indexed(S1, last);
        const found = yield* search({ query: "wren" });
        expect({ hits: found.hits.length, more: found.more }).toEqual({ hits: 8, more: true });
        const shown = yield* read({ session: S1 });
        expect({ messages: shown.messages.length, more: shown.more }).toEqual({
          messages: 20,
          more: true,
        });
      }),
    ),
  );
});

describe("pico/history/search total", () => {
  it.effect(
    "answers how many messages match, the same number the text shows, on every page and past the last",
    () =>
      withHistory(
        Effect.gen(function* () {
          yield* create(S1);
          const seqs = yield* write(S1, [
            ...Array.from({ length: 23 }, (_, i) => user(`wren ${i}`)),
            user("finch 1"),
            said("finch 2"),
          ]);
          const last = seqs.at(-1);
          if (last === undefined) return yield* Effect.die("nothing was written");
          yield* indexed(S1, last);
          const first = yield* search({ query: "wren", limit: 8 });
          expect({ hits: first.hits.length, more: first.more, total: first.total }).toEqual({
            hits: 8,
            more: true,
            total: 23,
          });
          expect(/^Matches 1-8 of (\d+),/u.exec(first.text)?.[1]).toBe(String(first.total));
          const past = yield* search({ query: "wren", offset: 30 });
          expect({ hits: past.hits.length, more: past.more, total: past.total }).toEqual({
            hits: 0,
            more: false,
            total: 23,
          });
          const none = yield* search({ query: "osprey" });
          expect({ hits: none.hits.length, more: none.more, total: none.total }).toEqual({
            hits: 0,
            more: false,
            total: 0,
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
    said("a4"),
    user("u4", "acme/notes"),
  ] as const;

  it.effect(
    "reads the newest first by default, pages after and before a seq, and keeps a role and senders",
    () =>
      withHistory(
        Effect.gen(function* () {
          yield* create(S1);
          yield* clockAt("2026-12-18T09:00:00+08:00");
          const [r1, r2, , r4, r5, r6, r7, r8, r9] = yield* write(S1, conversation);
          yield* indexed(S1, r9);
          const seqs = (answer: { readonly messages: ReadonlyArray<{ readonly seq: number }> }) =>
            answer.messages.map(({ seq }) => seq);
          const all = yield* read({ session: S1 });
          expect({ seqs: seqs(all), more: all.more }).toEqual({
            seqs: [r9, r8, r7, r6, r5, r4, r2, r1],
            more: false,
          });
          expect(all.text.split("\n")[0]).toBe("8 messages, newest first.");
          const newest = yield* read({ session: S1, limit: 3 });
          expect({ seqs: seqs(newest), more: newest.more }).toEqual({
            seqs: [r9, r8, r7],
            more: true,
          });
          expect(newest.text.split("\n")[0]).toBe(
            `3 messages, newest first. before: ${r7} with order: desc reads further back.`,
          );
          expect(seqs(yield* read({ session: S1, before: r7, order: "desc", limit: 3 }))).toEqual([
            r6,
            r5,
            r4,
          ]);
          const after = yield* read({ session: S1, after: r2, limit: 3 });
          expect({ seqs: seqs(after), more: after.more }).toEqual({
            seqs: [r4, r5, r6],
            more: true,
          });
          expect(after.text.split("\n")[0]).toBe(
            `3 messages, oldest first. after: ${r6} reads on.`,
          );
          expect(seqs(yield* read({ session: S1, after: r2, before: r6 }))).toEqual([r4, r5]);
          expect(seqs(yield* read({ session: S1, role: "user", from: ["acme/notes"] }))).toEqual([
            r9,
          ]);
          expect(
            seqs(yield* read({ session: S1, role: "assistant", order: "asc", limit: 2 })),
          ).toEqual([r2, r4]);
        }),
      ),
  );

  it.effect(
    "reads window messages that pass the filters on each side of around, and the message at around whatever its role",
    () =>
      withHistory(
        Effect.gen(function* () {
          yield* create(S1);
          const [r1, r2, r3, r4, r5, r6, r7, r8, r9] = yield* write(S1, conversation);
          yield* indexed(S1, r9);
          const around = (input: Omit<Parameters<typeof read>[0], "session">) =>
            Effect.map(read({ session: S1, ...input }), ({ messages, more, text }) => ({
              seqs: messages.map(({ seq }) => seq),
              more,
              first: text.split("\n")[0],
            }));
          expect(yield* around({ around: r6, role: "user", window: 1 })).toEqual({
            seqs: [r5, r6, r7],
            more: true,
            first: `3 messages around #${r6}. More lie beyond them; a larger window, after or before shows them.`,
          });
          expect(yield* around({ around: r4, role: "user", window: 2 })).toEqual({
            seqs: [r1, r4, r5, r7],
            more: true,
            first: `4 messages around #${r4}. More lie beyond them; a larger window, after or before shows them.`,
          });
          expect(yield* around({ around: r1, from: ["acme/notes"], window: 5 })).toEqual({
            seqs: [r1, r9],
            more: false,
            first: `2 messages around #${r1}.`,
          });
          expect((yield* around({ around: r3, window: 1 })).seqs).toEqual([r2, r4]);
          expect((yield* around({ around: r5 })).seqs).toEqual([r1, r2, r4, r5, r6, r7, r8]);
          expect(yield* failureOf(read({ session: S1, around: r5, after: r2 }))).toBe(
            "around takes no after, before, order or limit",
          );
          expect(yield* failureOf(read({ session: S1, window: 2 }))).toBe(
            "window goes with around",
          );
        }),
      ),
  );
});
