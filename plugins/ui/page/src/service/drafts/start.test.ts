import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Scheduler from "effect/Scheduler";
import * as Stream from "effect/Stream";
import { InputId } from "@usepico/loop/api";
import { SessionId } from "@usepico/transcript/api";
import { DraftMessageState, noWorkspace } from "@usepico/ui/client";
import { WorkspaceId } from "@usepico/workspaces/api";
import {
  allOf,
  deviceFile,
  ids,
  openDrafts,
  png,
  reload,
  s1,
  s2,
  textOf,
  typed,
  type Window,
} from "../../../test/drafts.ts";

const workspace = WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W1");
const fable = { provider: "acme", model: "fable", effort: "high" };

const taken = ({ drafts }: Window) =>
  drafts.discarded.pipe(
    Stream.take(1),
    Stream.runCollect,
    Effect.map(([all]) => all),
  );

describe("the draft of a session pico does not have", () => {
  it.effect(
    "starts with the model last chosen on this device for this pico, in this window or the last, and is there from the start, also in the next window",
    () =>
      Effect.gen(function* () {
        const file = yield* deviceFile;
        const first = yield* openDrafts(file);
        const blank = { session: s1, start: { workspace, model: null }, text: "" };
        expect(yield* first.drafts.begin(s1, workspace)).toMatchObject(blank);
        expect(yield* allOf(first)).toMatchObject([blank]);
        yield* first.drafts.chose(fable);
        expect((yield* first.drafts.begin(s2, workspace)).start?.model).toStrictEqual(fable);
        yield* first.stored;
        yield* first.close;
        const next = yield* openDrafts(file);
        expect(yield* allOf(next)).toMatchObject([blank, { start: { workspace, model: fable } }]);
        const s3 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T3");
        expect((yield* next.drafts.begin(s3, workspace)).start?.model).toStrictEqual(fable);
        const other = yield* openDrafts(file, "b/");
        expect((yield* other.drafts.begin(s3, workspace)).start?.model).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a choice of no workspace apart from none chosen yet and from a workspace, in the next window",
    () =>
      Effect.gen(function* () {
        const file = yield* deviceFile;
        const first = yield* openDrafts(file);
        const s3 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T3");
        yield* first.drafts.begin(s1, null);
        yield* first.drafts.begin(s2, noWorkspace);
        yield* first.drafts.begin(s3, workspace);
        for (const session of [s1, s2, s3]) yield* first.drafts.update(session, typed("hello"));
        yield* first.stored;
        yield* first.close;

        const next = yield* openDrafts(file);
        const kept = (yield* allOf(next))?.map(({ session, start }) => [session, start?.workspace]);
        expect(kept).toStrictEqual([
          [s1, null],
          [s2, noWorkspace],
          [s3, workspace],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "has no workspace until the user chooses one, and is back so in the next window, with its text, and can be discarded and restored",
    () =>
      Effect.gen(function* () {
        const file = yield* deviceFile;
        const first = yield* openDrafts(file);
        yield* first.drafts.begin(s1, null);
        yield* first.drafts.update(s1, typed("Read the README"));
        yield* first.stored;
        yield* first.close;

        const next = yield* openDrafts(file);
        const kept = {
          session: s1,
          start: { workspace: null, model: null },
          text: "Read the README",
        };
        expect(yield* allOf(next)).toMatchObject([kept]);
        expect(yield* next.drafts.discard(s1)).toBe(true);
        expect(yield* allOf(next)).toStrictEqual([]);
        yield* next.drafts.restore(s1);
        expect(yield* allOf(next)).toMatchObject([kept]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves the device with its images at the next start when it was discarded, and is back as it was once restored, also in the database, with images that were stored and one that was not yet",
    () =>
      Effect.gen(function* () {
        const file = yield* deviceFile;
        const window = yield* openDrafts(file);
        const { drafts, stored } = window;
        yield* drafts.begin(s1, workspace);
        yield* drafts.update(s1, typed("why?"));
        yield* drafts.attach(s1, [png("a.png", "bytes of a")]);
        yield* stored;
        yield* drafts.attach(s1, [png("b.png", "bytes of b")]);
        yield* drafts.begin(s2, workspace);
        yield* drafts.update(s2, typed("later"));
        const before = yield* drafts.of(s1);
        yield* drafts.attach(s2, [png("c.png", "bytes of c")]);
        expect(yield* drafts.discard(s2)).toBe(true);
        expect(yield* drafts.discard(s1)).toBe(true);
        expect(yield* allOf(window)).toStrictEqual([]);
        expect((yield* taken(window))?.map(({ session }) => session)).toStrictEqual([s2, s1]);
        yield* stored;

        yield* drafts.restore(s1);
        expect(yield* allOf(window)).toStrictEqual([before]);
        expect((yield* taken(window))?.map(({ session }) => session)).toStrictEqual([s2]);
        const contents = ["image/png: bytes of a", "image/png: bytes of b"];
        const read = (from: Window) =>
          Effect.forEach(before.images, (image) => textOf(from, s1, image));
        expect(yield* read(window)).toStrictEqual(contents);
        yield* stored;
        yield* window.close;
        const next = yield* openDrafts(file);
        expect(yield* allOf(next)).toStrictEqual([before]);
        expect(yield* read(next)).toStrictEqual(contents);
        expect(yield* taken(next)).toStrictEqual([]);
        yield* next.drafts.restore(s2);
        expect(yield* allOf(next)).toStrictEqual([before]);
        expect(yield* next.rows).toHaveLength(1);
        expect(yield* next.images).toStrictEqual(ids(before.images));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "has its images when the window reloads right after a restore, at whatever step of the discard that came, and none the user removed after it",
    () =>
      Effect.gen(function* () {
        const lost: Array<number> = [];
        const left: Array<number> = [];
        for (let step = 0; step < 60; step += 1) {
          const file = yield* deviceFile;
          const window = yield* openDrafts(file);
          const { drafts, stored } = window;
          const steps = Effect.promise(async () => {
            for (let turn = 0; turn < step; turn += 1)
              await new Promise((resolve) => setImmediate(resolve));
          });
          yield* drafts.begin(s1, workspace);
          const [a] = yield* drafts.attach(s1, [png("a.png", "a")]);
          yield* stored;
          yield* drafts.discard(s1);
          yield* steps;
          yield* drafts.restore(s1);
          yield* reload(window, file);

          const next = yield* openDrafts(file);
          if ((yield* textOf(next, s1, a)) !== "image/png: a") lost.push(step);
          yield* next.drafts.discard(s1);
          yield* steps;
          yield* next.drafts.restore(s1);
          yield* next.drafts.update(s1, (draft) => ({ ...draft, images: [] }));
          yield* next.written;
          if ((yield* next.images).length > 0) left.push(step);
          yield* next.close;
        }
        expect({ lost, left }).toStrictEqual({ lost: [], left: [] });
      }).pipe(
        // Lets another fiber run between any two operations, as the scheduler may.
        Effect.provideService(Scheduler.MaxOpsBeforeYield, 1),
        Effect.scoped,
      ),
    30_000,
  );

  it.effect(
    "stays while a message of it is on its way, and a discarded one takes no change until it is restored",
    () =>
      Effect.gen(function* () {
        const window = yield* openDrafts(yield* deviceFile);
        const { drafts } = window;
        yield* drafts.begin(s1, workspace);
        const message = (state: DraftMessageState) => ({
          id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WV001"),
          text: "hello",
          images: [],
          state,
        });
        yield* drafts.update(s1, (draft) => ({
          ...draft,
          messages: [message(DraftMessageState.Sending())],
        }));
        expect(yield* drafts.discard(s1)).toBe(false);
        expect([(yield* allOf(window))?.length, yield* taken(window)]).toStrictEqual([1, []]);

        const failed = message(DraftMessageState.Failed({ reason: "pico/server stopped" }));
        const before = yield* drafts.update(s1, (draft) => ({ ...draft, messages: [failed] }));
        expect(yield* drafts.discard(s1)).toBe(true);
        for (const text of ["", "late"]) {
          expect((yield* drafts.update(s1, typed(text))).start).toBeNull();
          expect([yield* allOf(window), yield* taken(window)]).toStrictEqual([[], [before]]);
        }
        yield* drafts.restore(s1);
        expect(yield* allOf(window)).toStrictEqual([before]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "takes no image once it was discarded, so that none is left on the device after a restore",
    () =>
      Effect.gen(function* () {
        const window = yield* openDrafts(yield* deviceFile);
        const { drafts, stored, images } = window;
        yield* drafts.begin(s1, workspace);
        const kept = yield* drafts.attach(s1, [png("a.png", "a")]);
        yield* stored;
        yield* drafts.discard(s1);
        expect(yield* drafts.attach(s1, [png("late.png", "late")])).toStrictEqual([]);
        yield* drafts.restore(s1);
        yield* stored;
        expect((yield* drafts.of(s1)).images).toStrictEqual(kept);
        expect(yield* images).toStrictEqual(ids(kept));
      }).pipe(Effect.scoped),
  );

  it.effect("does not come back at the next start when its row cannot be removed then", () =>
    Effect.gen(function* () {
      const file = yield* deviceFile;
      const { drafts, sql, stored, rows, close } = yield* openDrafts(file);
      yield* drafts.begin(s1, workspace);
      yield* drafts.update(s1, typed("hello"));
      yield* drafts.update(s2, typed("later"));
      yield* drafts.discard(s1);
      yield* stored;
      yield* sql`CREATE TRIGGER stuck BEFORE DELETE ON device_drafts
        BEGIN SELECT RAISE(ABORT, 'the row is stuck'); END`;
      expect(yield* rows).toHaveLength(2);
      yield* close;
      const next = yield* openDrafts(file);
      expect((yield* allOf(next))?.map(({ text }) => text)).toStrictEqual(["later"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "cannot come back when it was discarded blank, and one of a session pico has is not discarded",
    () =>
      Effect.gen(function* () {
        const window = yield* openDrafts(yield* deviceFile);
        const { drafts, stored, rows } = window;
        yield* drafts.begin(s1, workspace);
        yield* drafts.update(s1, typed("  "));
        expect(yield* drafts.discard(s1)).toBe(false);
        yield* drafts.update(s2, typed("hello"));
        expect(yield* drafts.discard(s2)).toBe(false);
        expect(yield* taken(window)).toStrictEqual([]);
        expect((yield* allOf(window))?.map(({ text }) => text)).toStrictEqual(["hello"]);
        yield* drafts.restore(s1);
        yield* stored;
        expect(yield* rows).toHaveLength(1);
      }).pipe(Effect.scoped),
  );
});
