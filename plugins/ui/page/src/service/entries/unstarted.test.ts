import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { deviceDbAt } from "@usepico/ui-page/testing";
import { SessionId, Seq } from "@usepico/transcript/api";
import { WorkspaceId } from "@usepico/workspaces/api";
import { makePico, note, openWindow, quiet, until } from "../../../test/entries.ts";

const fresh = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T9");
const sqlOf = (database: Context.Context<SqlClient.SqlClient>) =>
  Context.get(database, SqlClient.SqlClient);

const workspace = WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W1");

it.effect(
  "the entries of a session that has only a draft wait, while it is discarded too, and come to every reader that was there once pico has the session",
  () =>
    Effect.gen(function* () {
      const pico = yield* makePico;
      yield* pico.start;
      const database = yield* Layer.build(deviceDbAt());
      const window = yield* openWindow(pico, Layer.succeedContext(database));
      yield* window.linked("Connected");
      const { drafts, entries } = window;
      yield* drafts.begin(fresh, workspace);
      yield* drafts.update(fresh, (draft) => ({ ...draft, text: "hello" }));
      const all = yield* window.read(entries.of(fresh));
      const newest = yield* window.read(entries.latest(fresh, "acme/note"));
      const content = yield* window.read(entries.load(fresh, [Seq.make(1)]));
      yield* drafts.discard(fresh);
      const meanwhile = yield* window.read(entries.of(fresh));
      yield* quiet;
      yield* drafts.restore(fresh);
      yield* quiet;
      const readers = [all, newest, content, meanwhile];
      for (const reader of readers) expect(reader).toMatchObject({ seen: [], ended: [] });
      expect([window.asked("outline"), window.asked("details")]).toStrictEqual([[], []]);

      yield* pico.create(fresh);
      yield* pico.write(fresh, note("first"));
      yield* drafts.update(fresh, (draft) => ({ ...draft, start: null }));
      yield* until("the entries", () => readers.every(({ seen }) => seen.at(-1) !== undefined));
      yield* until("the content", () => content.ended.length > 0);
      yield* until("the note", () => newest.seen.at(-1) !== null);
      yield* quiet;
      expect(yield* sqlOf(database)`SELECT * FROM device_deleted`).toStrictEqual([]);
      for (const { seen, ended } of [all, meanwhile]) {
        expect(seen.at(-1)?.map(({ data }) => data)).toStrictEqual(["first"]);
        expect(ended).toStrictEqual([]);
      }
      expect(newest.seen.at(-1)?.data).toBe("first");
      expect(content.seen.at(-1)).toBeNull();
    }).pipe(Effect.scoped),
  30_000,
);

it.effect(
  "keeps a draft with a start that a blank discard and a new start brought back, while a reader waited for it, though pico has no such session",
  () =>
    Effect.gen(function* () {
      const pico = yield* makePico;
      yield* pico.start;
      const database = yield* Layer.build(deviceDbAt());
      const window = yield* openWindow(pico, Layer.succeedContext(database));
      yield* window.linked("Connected");
      const { drafts, entries } = window;
      yield* drafts.begin(fresh, workspace);
      const reader = yield* window.read(entries.of(fresh));
      yield* drafts.discard(fresh);
      yield* quiet;
      yield* drafts.begin(fresh, workspace);
      yield* quiet;
      yield* quiet;
      expect((yield* drafts.of(fresh)).start).not.toBeNull();
      expect(reader.ended).toStrictEqual([]);
      expect(window.asked("outline")).toStrictEqual([]);

      yield* pico.create(fresh);
      yield* pico.write(fresh, note("first"));
      yield* drafts.update(fresh, (draft) => ({ ...draft, start: null }));
      yield* until("the entries", () => reader.seen.at(-1) !== undefined);
      yield* quiet;
      expect(yield* sqlOf(database)`SELECT * FROM device_deleted`).toStrictEqual([]);
    }).pipe(Effect.scoped),
  30_000,
);
