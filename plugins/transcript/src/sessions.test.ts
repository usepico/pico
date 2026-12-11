import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { Actions } from "@pico/kernel-api";
import { TranscriptApi } from "@pico/plugin-transcript/api";
import { asChat, dataDir, inputId, S1, S2, S9 } from "../test/chat.ts";

const { create, session, send, read } = TranscriptApi.actions;
const remove = TranscriptApi.actions.delete;

describe("sessions", () => {
  it.effect(
    "create answers Created, then Exists for the same id, and session answers its id and cwd, or null for an id never created",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const answers = yield* asChat(
          dir,
          Effect.all([
            Actions.call(create, { id: S1, cwd: "/tmp/w" }),
            Actions.call(create, { id: S1, cwd: "/tmp/other" }),
            Actions.call(session, { session: S1 }),
            Actions.call(session, { session: S9 }),
          ]),
        );
        expect(answers).toStrictEqual([
          { _tag: "Created" },
          { _tag: "Exists" },
          { id: S1, cwd: "/tmp/w" },
          null,
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "delete answers Deleted, then NotFound, and leaves another session's entries readable",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const answers = yield* asChat(
          dir,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w" });
            yield* Actions.call(create, { id: S2, cwd: "/tmp/w" });
            yield* Actions.call(send, { session: S1, id: inputId(1), text: "one" });
            yield* Actions.call(send, { session: S2, id: inputId(2), text: "two" });
            return {
              deleted: yield* Actions.call(remove, { session: S1 }),
              again: yield* Actions.call(remove, { session: S1 }),
              gone: yield* Actions.call(session, { session: S1 }),
              left: yield* Actions.call(read, { session: S1 }),
              kept: (yield* Actions.call(read, { session: S2 })).map(({ data }) => data.text),
            };
          }),
        );
        expect(answers).toStrictEqual({
          deleted: { _tag: "Deleted" },
          again: { _tag: "NotFound" },
          gone: null,
          left: [],
          kept: ["two"],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a deleted session's text is in neither transcript.db nor its -wal after a checkpoint",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const dir = yield* dataDir;
        const secret = "SECRET-5f0c2a9e7b";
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
            yield* Actions.call(send, { session: S1, id: inputId(1), text: secret });
            const before = yield* Effect.orDie(holding());
            yield* Actions.call(remove, { session: S1 });
            yield* Effect.sync(() => {
              const db = new Database(`${dir}/transcript.db`);
              db.run("PRAGMA wal_checkpoint(TRUNCATE)");
              db.close();
            });
            return { before: before.includes(true), after: yield* Effect.orDie(holding()) };
          }),
        );
        expect(found).toStrictEqual({ before: true, after: [false, false] });
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );
});
