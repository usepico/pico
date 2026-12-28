import { Database } from "bun:sqlite";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { asChat, dataDir, S1, S2, S9, written } from "../test/chat.ts";

const { create, session, list, read, sessions } = TranscriptApi.actions;
const wasDeleted = TranscriptApi.actions["was-deleted"];
const remove = TranscriptApi.actions.delete;

describe("sessions", () => {
  it.effect(
    "create answers Created, then Exists for the same id, and session answers its id and cwd, or null for an id never created; list answers every session's id and cwd in id order, nothing on a fresh store; delete answers Deleted, then NotFound, drops the session from session and list, and leaves another session's entries readable",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const answers = yield* asChat(
          dir,
          Effect.gen(function* () {
            const fresh = yield* Actions.call(list, {});
            const created = yield* Effect.all([
              Actions.call(create, { id: S2, cwd: "/tmp/two" }),
              Actions.call(create, { id: S1, cwd: "/tmp/w" }),
              Actions.call(create, { id: S1, cwd: "/tmp/other" }),
            ]);
            yield* written(S1, [{ kind: "input", data: "one" }]);
            yield* written(S2, [{ kind: "input", data: "two" }]);
            return {
              fresh,
              created,
              found: yield* Effect.all([
                Actions.call(session, { session: S1 }),
                Actions.call(session, { session: S9 }),
              ]),
              both: yield* Actions.call(list, {}),
              deleted: yield* Effect.all([
                Actions.call(remove, { session: S1 }),
                Actions.call(remove, { session: S1 }),
              ]),
              gone: yield* Actions.call(session, { session: S1 }),
              left: yield* Actions.call(read, { session: S1 }),
              kept: (yield* Actions.call(read, { session: S2 })).entries.map(({ data }) => data),
              listed: yield* Actions.call(list, {}),
            };
          }),
        );
        expect(answers).toStrictEqual({
          fresh: [],
          created: [{ _tag: "Created" }, { _tag: "Created" }, { _tag: "Exists" }],
          found: [{ id: S1, cwd: "/tmp/w" }, null],
          both: [
            { id: S1, cwd: "/tmp/w" },
            { id: S2, cwd: "/tmp/two" },
          ],
          deleted: [{ _tag: "Deleted" }, { _tag: "NotFound" }],
          gone: null,
          left: { entries: [], last: null },
          kept: ["two"],
          listed: [{ id: S2, cwd: "/tmp/two" }],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sessions first delivers the list that list answers, then the whole new list after each create or delete",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const seen = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S2, cwd: "/tmp/two" });
            const lists = yield* Queue.unbounded<unknown>();
            yield* Effect.forkChild(
              Stream.runForEach(yield* Actions.subscribe(sessions, {}), (item) =>
                Queue.offer(lists, item),
              ),
            );
            const items: Array<unknown> = [];
            const changed = Effect.gen(function* () {
              for (;;) {
                const item = yield* Queue.take(lists);
                if (items.length > 0 && Equal.equals(item, items.at(-1))) continue;
                items.push(item);
                return;
              }
            });
            yield* changed;
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w" });
            yield* changed;
            yield* Actions.call(create, { id: S1, cwd: "/tmp/other" });
            yield* Actions.call(remove, { session: S2 });
            yield* changed;
            yield* Actions.call(remove, { session: S2 });
            yield* Actions.call(remove, { session: S1 });
            yield* changed;
            return { items, listed: yield* Actions.call(list, {}) };
          }),
        );
        expect(seen).toStrictEqual({
          items: [
            [{ id: S2, cwd: "/tmp/two" }],
            [
              { id: S1, cwd: "/tmp/w" },
              { id: S2, cwd: "/tmp/two" },
            ],
            [{ id: S1, cwd: "/tmp/w" }],
            [],
          ],
          listed: [],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "create answers Deleted, creating nothing, for the id of a deleted session, through list, session and wasDeleted, while an id that never had a session or whose delete answered NotFound stays free",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const seen = yield* asChat(
          dir,
          Effect.gen(function* () {
            const first = yield* Actions.call(create, { id: S1, cwd: "/tmp/w" });
            const exists = yield* Actions.call(create, { id: S1, cwd: "/tmp/w" });
            const before = yield* Actions.call(wasDeleted, { session: S1 });
            const notFound = yield* Actions.call(remove, { session: S2 });
            yield* Actions.call(remove, { session: S1 });
            const after = [
              yield* Actions.call(create, { id: S1, cwd: "/tmp/again" }),
              yield* Actions.call(create, { id: S1, cwd: "/tmp/again" }),
            ];
            return {
              answers: [first, exists, notFound, ...after],
              was: [
                before,
                yield* Actions.call(wasDeleted, { session: S1 }),
                yield* Actions.call(wasDeleted, { session: S2 }),
              ],
              found: yield* Actions.call(session, { session: S1 }),
              listed: yield* Actions.call(list, {}),
              free: yield* Actions.call(create, { id: S2, cwd: "/tmp/two" }),
            };
          }),
        );
        expect(seen).toStrictEqual({
          answers: [
            { _tag: "Created" },
            { _tag: "Exists" },
            { _tag: "NotFound" },
            { _tag: "Deleted" },
            { _tag: "Deleted" },
          ],
          was: [false, true, false],
          found: null,
          listed: [],
          free: { _tag: "Created" },
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps only the id and the time of a deleted session, for ever: no text, and create still answers Deleted after a restart",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const secret = `SECRET-${crypto.randomUUID()}`;
        yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: `/tmp/${secret}` });
            yield* written(S1, [{ kind: "input", data: { text: secret } }]);
            yield* Actions.call(remove, { session: S1 });
          }),
        );
        const marks = new Database(`${dir}/transcript.db`, { readonly: true })
          .query("SELECT * FROM deleted_sessions")
          .all();
        expect(marks).toStrictEqual([{ id: S1, deleted_at: expect.any(Number) }]);
        const again = yield* asChat(
          dir,
          Effect.all([Actions.call(create, { id: S1, cwd: "/tmp/w" }), Actions.call(list, {})]),
        );
        expect(again).toStrictEqual([{ _tag: "Deleted" }, []]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "never leaves a live session with a mark when a create races the delete of the same id, 200 rounds",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const rounds = yield* asChat(
          dir,
          Effect.forEach(
            Array.from({ length: 200 }, (_, n) =>
              SessionId.make(`01KDVDNA006WS0A7AS7VS1R${String(n).padStart(3, "0")}`),
            ),
            (id) =>
              Effect.gen(function* () {
                yield* Actions.call(create, { id, cwd: "/tmp/w" });
                yield* Effect.all(
                  [
                    Actions.call(remove, { session: id }),
                    Actions.call(create, { id, cwd: "/tmp/w" }),
                  ],
                  { concurrency: "unbounded" },
                );
                return {
                  live: (yield* Actions.call(session, { session: id })) !== null,
                  marked: yield* Actions.call(wasDeleted, { session: id }),
                };
              }),
          ),
        );
        expect(rounds.filter(({ live, marked }) => live === marked)).toStrictEqual([]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "a deleted session's text is in neither transcript.db nor its -wal once delete answers",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const dir = yield* dataDir;
        const secret = `SECRET-${crypto.randomUUID()}`;
        const files = [`${dir}/transcript.db`, `${dir}/transcript.db-wal`];
        const holding = () =>
          Effect.forEach(files, (file) =>
            Effect.map(fs.readFile(file), (bytes) =>
              new TextDecoder().decode(bytes).includes(secret),
            ),
          );
        const found = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w" });
            yield* written(S1, [{ kind: "input", key: secret, data: { text: secret } }]);
            const before = yield* Effect.orDie(holding());
            yield* Actions.call(remove, { session: S1 });
            return { before: before.includes(true), after: yield* Effect.orDie(holding()) };
          }),
        );
        expect(found).toStrictEqual({ before: true, after: [false, false] });
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );
});
