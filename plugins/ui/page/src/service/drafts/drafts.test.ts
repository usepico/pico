import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as Stream from "effect/Stream";
import * as Tracer from "effect/Tracer";
import { tempDir } from "@usepico/kernel/testing";
import { InputId } from "@usepico/loop/api";
import { SessionId } from "@usepico/transcript/api";
import { type Draft, type DraftImage, DraftMessageState, Drafts } from "@usepico/ui/client";
import { DraftsLive, DraftStore, Leaving } from "@usepico/ui-page/front-end";
import { deviceDbAt } from "@usepico/ui-page/testing";

const s1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1");
const s2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T2");
const inputId = InputId.make("01KDVDNAZ9GMVY4WD7SY5WV001");

const png = (name: string, bytes: string) => new File([bytes], name, { type: "image/png" });

const typed = (text: string) => (draft: Draft) => ({ ...draft, text });

// Moves what the field holds into a message on its way, as a composer does when the user sends.
const submitted = (draft: Draft): Draft => ({
  ...draft,
  text: "",
  images: [],
  messages: [
    ...draft.messages,
    { id: inputId, text: draft.text, images: draft.images, state: DraftMessageState.Sending() },
  ],
});

// Fails when the effect waits for anything.
const inThisTask = <A>(effect: Effect.Effect<A>) => Effect.runSync(effect);

const deviceFile = Effect.map(tempDir, (dir) => `${dir}/device.db`);

// A window's Drafts over the device database in the file, until close. leave gives the statements the
// window hands the database worker as its page goes.
const openDrafts = (file: string, pico = "a/") =>
  Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const database = yield* Layer.buildWithScope(Layer.orDie(deviceDbAt(file)), scope);
    let leave = (): ReadonlyArray<Statement.Statement<unknown>> => [];
    const context = yield* Layer.buildWithScope(
      DraftsLive.pipe(Layer.provide(DraftStore.layer(pico))),
      scope,
    ).pipe(
      Effect.provideContext(
        Context.add(
          database,
          Leaving,
          Leaving.of({
            run: (statements) =>
              Effect.sync(() => {
                leave = statements;
              }),
          }),
        ),
      ),
    );
    const sql = Context.get(database, SqlClient.SqlClient);
    const drafts = Context.get(context, Drafts);
    return {
      drafts,
      sql,
      leave: () => leave(),
      // Lets the writes of all changes made so far run, one after another.
      stored: Effect.yieldNow.pipe(Effect.repeat({ times: 1_000 })),
      close: Scope.close(scope, Exit.void),
      images: Effect.map(
        sql<{ readonly image: string }>`SELECT image FROM device_draft_images ORDER BY image`,
        (rows) => rows.map(({ image }) => image),
      ),
      rows: Effect.map(
        sql<{
          readonly draft: string;
        }>`SELECT session || draft AS draft FROM device_drafts`,
        (rows) => rows.map(({ draft }) => draft),
      ),
    };
  });

type Window = Effect.Success<ReturnType<typeof openDrafts>>;

const textOf = ({ drafts }: Window, session: SessionId, image: DraftImage | undefined) =>
  Effect.gen(function* () {
    if (image === undefined) return "no image";
    const blob = yield* drafts.image(session, image.id);
    return blob === null ? null : `${blob.type}: ${yield* Effect.promise(() => blob.text())}`;
  });

const allOf = ({ drafts }: Window) =>
  drafts.all.pipe(
    Stream.take(1),
    Stream.runCollect,
    Effect.map(([all]) => all),
  );

const ids = (images: ReadonlyArray<DraftImage>) => images.map(({ id }) => id).toSorted();

describe("the drafts of a window", () => {
  it.effect(
    "are in the next window as they were, each with its session's text, images and failed messages, and those of another pico are not",
    () =>
      Effect.gen(function* () {
        const file = yield* deviceFile;
        const first = yield* openDrafts(file);
        yield* first.drafts.update(s1, typed("look"));
        yield* first.drafts.attach(s1, [png("a.png", "bytes of a")]);
        yield* first.drafts.update(s1, submitted);
        const failed = DraftMessageState.Failed({ reason: "pico/server stopped" });
        yield* first.drafts.update(s1, (draft) => ({
          ...draft,
          messages: draft.messages.map((message) => ({ ...message, state: failed })),
        }));
        yield* first.drafts.update(s1, typed("hello"));
        yield* first.drafts.attach(s1, [png("b.png", "bytes of b")]);
        yield* first.drafts.update(s2, typed("later"));
        const before = yield* allOf(first);
        yield* first.stored;
        yield* first.close;

        const next = yield* openDrafts(file);
        expect(yield* allOf(next)).toStrictEqual(before);
        const draft = yield* next.drafts.of(s1);
        expect(draft).toMatchObject({
          session: s1,
          text: "hello",
          images: [{ name: "b.png" }],
          messages: [{ id: inputId, text: "look", images: [{ name: "a.png" }], state: failed }],
        });
        expect(yield* textOf(next, s1, draft.images[0])).toBe("image/png: bytes of b");
        expect(yield* textOf(next, s1, draft.messages[0]?.images[0])).toBe("image/png: bytes of a");
        expect((yield* next.drafts.of(s2)).text).toBe("later");

        const other = yield* openDrafts(file, "b/");
        expect(yield* allOf(other)).toStrictEqual([]);
        yield* other.drafts.update(s1, typed("of b"));
        yield* other.stored;
        const again = yield* openDrafts(file);
        expect((yield* again.drafts.of(s1)).text).toBe("hello");
      }).pipe(Effect.scoped),
  );

  it.effect("hold a message on its way when the window closed as interrupted, under its id", () =>
    Effect.gen(function* () {
      const file = yield* deviceFile;
      const first = yield* openDrafts(file);
      yield* first.drafts.update(s1, typed("hi"));
      yield* first.drafts.update(s1, submitted);
      yield* first.stored;
      yield* first.close;
      const next = yield* openDrafts(file);
      expect((yield* next.drafts.of(s1)).messages).toStrictEqual([
        { id: inputId, text: "hi", images: [], state: { _tag: "Interrupted" } },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "lose an image whose bytes the last window had not stored, and a message with nothing else",
    () =>
      Effect.gen(function* () {
        const file = yield* deviceFile;
        const first = yield* openDrafts(file);
        yield* first.drafts.attach(s1, [png("sent.png", "s")]);
        yield* first.drafts.update(s1, submitted);
        yield* first.drafts.update(s1, typed("hello"));
        const [lost] = yield* first.drafts.attach(s1, [png("lost.png", "l")]);
        yield* first.drafts.attach(s1, [png("kept.png", "k")]);
        yield* first.drafts.attach(s2, [png("only.png", "o")]);
        yield* first.stored;
        const { images, messages } = yield* first.drafts.of(s1);
        const kept = images.filter((image) => image !== lost);
        expect([kept.length, messages.length]).toStrictEqual([1, 1]);
        yield* first.sql`DELETE FROM device_draft_images WHERE image != ${kept[0]?.id}`;
        yield* first.close;
        const next = yield* openDrafts(file);
        expect(yield* allOf(next)).toStrictEqual([
          { session: s1, text: "hello", images: kept, messages: [] },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "are read as all drafts that hold something, again after each change, without the bytes of an image",
    () =>
      Effect.gen(function* () {
        const { drafts } = yield* openDrafts(yield* deviceFile);
        const seen: Array<ReadonlyArray<Draft>> = [];
        yield* Stream.runForEach(drafts.all, (all) => Effect.sync(() => seen.push(all))).pipe(
          Effect.forkScoped,
        );
        const shows = (count: number) =>
          Effect.yieldNow.pipe(Effect.repeat({ until: () => seen.length >= count, times: 1_000 }));
        yield* shows(1);
        yield* drafts.update(s1, typed("a"));
        yield* shows(2);
        const images = yield* drafts.attach(s2, [png("a.png", "bytes")]);
        yield* shows(3);
        yield* drafts.update(s1, typed(""));
        yield* shows(4);
        const one = { session: s1, text: "a", images: [], messages: [] };
        const two = { session: s2, text: "", images, messages: [] };
        expect(seen).toStrictEqual([[], [one], [one, two], [two]]);
        expect(images).toStrictEqual([{ id: expect.any(String), name: "a.png" }]);
        expect(yield* drafts.of(s1)).toStrictEqual({ ...one, text: "" });
      }).pipe(Effect.scoped),
  );

  it.effect("are given as they are now to a reader that was slow, not each as they were", () =>
    Effect.gen(function* () {
      const { drafts, stored } = yield* openDrafts(yield* deviceFile);
      const seen: Array<ReadonlyArray<string>> = [];
      const slow = yield* Deferred.make<void>();
      yield* Stream.runForEach(drafts.all, (all) =>
        Effect.andThen(
          Effect.sync(() => seen.push(all.map(({ text }) => text))),
          Deferred.await(slow),
        ),
      ).pipe(Effect.forkScoped);
      yield* stored;
      for (const text of ["a", "ab", "abc"]) yield* drafts.update(s1, typed(text));
      yield* stored;
      yield* Deferred.succeed(slow, undefined);
      yield* stored;
      yield* drafts.update(s1, typed("abcd"));
      yield* stored;
      expect(seen).toStrictEqual([[], ["abc"], ["abcd"]]);
    }).pipe(Effect.scoped),
  );
});

describe("a change of a draft", () => {
  it.effect("stays with its session, also when it answers the draft of another", () =>
    Effect.gen(function* () {
      const file = yield* deviceFile;
      const first = yield* openDrafts(file);
      yield* first.drafts.update(s1, typed("of s1"));
      const other = yield* first.drafts.of(s1);
      expect((yield* first.drafts.update(s2, () => other)).session).toBe(s2);
      const both = [
        { session: s1, text: "of s1", images: [], messages: [] },
        { session: s2, text: "of s1", images: [], messages: [] },
      ];
      expect(yield* allOf(first)).toStrictEqual(both);
      yield* first.stored;
      yield* first.close;
      expect(yield* allOf(yield* openDrafts(file))).toStrictEqual(both);
    }).pipe(Effect.scoped),
  );

  it.effect("is all a plugin can make: it cannot forget a session's draft", () =>
    Effect.gen(function* () {
      const { drafts } = yield* openDrafts(yield* deviceFile);
      expect(Object.keys(drafts).toSorted()).toStrictEqual([
        "all",
        "attach",
        "image",
        "of",
        "update",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "is there in the same task, also while the database is busy, and the writes behind a slow one are one",
    () =>
      Effect.gen(function* () {
        const { drafts, sql, stored, leave, rows } = yield* openDrafts(yield* deviceFile);
        yield* sql`CREATE TABLE written (draft TEXT)`;
        for (const event of ["INSERT", "UPDATE"])
          yield* sql.unsafe(`CREATE TRIGGER noted_${event} AFTER ${event} ON device_drafts
            BEGIN INSERT INTO written VALUES (new.draft ->> 'text'); END`);
        const busy = yield* Deferred.make<void>();
        const started = yield* Deferred.make<void>();
        yield* sql
          .withTransaction(
            Effect.andThen(Deferred.succeed(started, undefined), Deferred.await(busy)),
          )
          .pipe(Effect.forkScoped);
        yield* Deferred.await(started);
        const texts = Array.from("a sentence", (_, at) => "a sentence".slice(0, at + 1));
        for (const text of texts) {
          expect(inThisTask(drafts.update(s1, typed(text))).text).toBe(text);
          expect(inThisTask(drafts.of(s1)).text).toBe(text);
        }
        // What the page hands the worker as it goes: the newest state, once.
        yield* stored;
        expect(leave().map((statement) => statement.compile()[1])).toStrictEqual([
          ["a/", s1, '{"text":"a sentence","images":[],"messages":[]}'],
        ]);
        yield* Deferred.succeed(busy, undefined);
        yield* stored;
        const written = yield* sql<{ readonly draft: string }>`SELECT draft FROM written`;
        expect(written.map(({ draft }) => draft)).toStrictEqual(["a sentence"]);
        expect(yield* rows).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "that waits for a busy database is handed to the page that goes, the texts of all sessions ahead of any image, and does no harm once it was stored",
    () =>
      Effect.gen(function* () {
        const window = yield* openDrafts(yield* deviceFile);
        const { drafts, sql, stored, leave, rows, images } = window;
        const busy = yield* Deferred.make<void>();
        yield* sql.withTransaction(Deferred.await(busy)).pipe(Effect.forkScoped);
        yield* Effect.yieldNow;
        const [a] = yield* drafts.attach(s1, [png("a.png", "a")]);
        const [b] = yield* drafts.attach(s2, [png("b.png", "b")]);
        const both = [a, b].flatMap((image) => image ?? []);
        yield* stored;
        const last = leave();
        yield* Deferred.succeed(busy, undefined);
        yield* stored;
        expect(leave()).toStrictEqual([]);
        for (const statement of last) yield* statement;
        expect(yield* images).toStrictEqual(ids(both));

        yield* sql`DELETE FROM device_drafts`;
        for (const statement of last.slice(0, 2)) yield* statement;
        expect([yield* rows, yield* images]).toMatchObject([{ length: 2 }, []]);
        for (const statement of last.slice(2)) yield* statement;
        expect(yield* textOf(window, s1, a)).toBe("image/png: a");
        expect(yield* textOf(window, s2, b)).toBe("image/png: b");
      }).pipe(Effect.scoped),
  );

  it.effect("writes the bytes of each image once, whatever is typed after", () =>
    Effect.gen(function* () {
      const spans: Array<Tracer.NativeSpan> = [];
      const { drafts, stored } = yield* openDrafts(yield* deviceFile).pipe(
        Effect.withTracer(
          Tracer.make({
            span: (options) => {
              const span = new Tracer.NativeSpan(options);
              spans.push(span);
              return span;
            },
          }),
        ),
      );
      const writes = (table: string) =>
        spans.filter((span) =>
          String(span.attributes.get("db.query.text")).includes(`INSERT INTO ${table} `),
        ).length;
      yield* drafts.attach(s1, [png("a.png", "a"), png("b.png", "b")]);
      yield* stored;
      for (let count = 1; count <= 20; count++) {
        yield* drafts.update(s1, typed("x".repeat(count)));
        yield* stored;
      }
      expect([writes("device_drafts"), writes("device_draft_images")]).toStrictEqual([21, 2]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "that drops an image takes its bytes off the device, keeps those a message took along, and an emptied draft leaves nothing",
    () =>
      Effect.gen(function* () {
        const window = yield* openDrafts(yield* deviceFile);
        const { drafts, stored, images, rows } = window;
        const [a, b, c] = yield* drafts.attach(s1, [
          png("a.png", "a"),
          png("b.png", "b"),
          png("c.png", "c"),
        ]);
        const others = yield* drafts.attach(s2, [png("d.png", "d")]);
        yield* stored;
        yield* drafts.update(s1, (draft) => ({
          ...draft,
          images: draft.images.filter((image) => image !== a),
        }));
        expect(yield* textOf(window, s1, a)).toBeNull();
        expect(yield* textOf(window, s2, b)).toBeNull();
        expect(yield* textOf(window, s1, b)).toBe("image/png: b");
        yield* stored;
        const left = [b, c].flatMap((image) => image ?? []);
        expect(yield* images).toStrictEqual(ids([...left, ...others]));

        yield* drafts.update(s1, submitted);
        yield* stored;
        expect(yield* images).toStrictEqual(ids([...left, ...others]));
        yield* drafts.update(s1, (draft) => ({ ...draft, messages: [] }));
        yield* stored;
        expect(yield* images).toStrictEqual(ids(others));
        expect(yield* rows).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect("that drops an image before its bytes are stored stores none", () =>
    Effect.gen(function* () {
      const window = yield* openDrafts(yield* deviceFile);
      const { drafts, stored, images, rows } = window;
      const [image] = yield* drafts.attach(s1, [png("a.png", "a")]);
      yield* drafts.update(s1, () => ({ session: s1, text: "", images: [], messages: [] }));
      expect(yield* textOf(window, s1, image)).toBeNull();
      yield* stored;
      expect([yield* images, yield* rows]).toStrictEqual([[], []]);
    }).pipe(Effect.scoped),
  );
});

describe("a device database that fails", () => {
  it.effect("costs no draft while the window is open, and the next change is stored whole", () =>
    Effect.gen(function* () {
      const file = yield* deviceFile;
      const window = yield* openDrafts(file);
      const { drafts, sql, stored, rows } = window;
      yield* sql`CREATE TRIGGER full BEFORE INSERT ON device_drafts
        BEGIN SELECT RAISE(ABORT, 'the disk is full'); END`;
      const [image] = yield* drafts.attach(s1, [png("a.png", "a")]);
      yield* drafts.update(s1, typed("hello"));
      yield* stored;
      expect(yield* rows).toStrictEqual([]);
      expect((yield* drafts.of(s1)).text).toBe("hello");
      expect(yield* textOf(window, s1, image)).toBe("image/png: a");
      yield* sql`DROP TRIGGER full`;
      yield* drafts.update(s1, typed("hello again"));
      yield* stored;
      yield* window.close;
      const next = yield* openDrafts(file);
      expect((yield* next.drafts.of(s1)).text).toBe("hello again");
      expect(yield* textOf(next, s1, image)).toBe("image/png: a");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a draft it could not store for the page that goes and for the next change of any session, with its images",
    () =>
      Effect.gen(function* () {
        const file = yield* deviceFile;
        const window = yield* openDrafts(file);
        const { drafts, sql, stored, leave, rows, images } = window;
        const fails = (table: string) =>
          sql.unsafe(`CREATE TRIGGER full BEFORE INSERT ON ${table}
            BEGIN SELECT RAISE(ABORT, 'the disk is full'); END`);
        yield* fails("device_drafts");
        yield* drafts.update(s1, typed("hello"));
        const [a] = yield* drafts.attach(s1, [png("a.png", "a")]);
        yield* stored;
        yield* sql`DROP TRIGGER full`;
        expect(yield* rows).toStrictEqual([]);
        expect(leave().map((statement) => statement.compile()[1].slice(0, 2))).toStrictEqual([
          ["a/", s1],
          ["a/", s1],
        ]);
        yield* drafts.update(s2, typed("later"));
        yield* stored;
        expect(yield* rows).toHaveLength(2);
        expect(leave()).toStrictEqual([]);

        yield* fails("device_draft_images");
        const [b] = yield* drafts.attach(s1, [png("b.png", "b")]);
        yield* stored;
        yield* sql`DROP TRIGGER full`;
        expect(yield* images).toStrictEqual(ids(a === undefined ? [] : [a]));
        yield* drafts.update(s2, typed("later on"));
        yield* stored;
        yield* window.close;
        const next = yield* openDrafts(file);
        expect((yield* next.drafts.of(s1)).text).toBe("hello");
        expect(yield* textOf(next, s1, a)).toBe("image/png: a");
        expect(yield* textOf(next, s1, b)).toBe("image/png: b");
      }).pipe(Effect.scoped),
  );

  it.effect("hands an image it could not store to the page that goes, though nothing changed", () =>
    Effect.gen(function* () {
      const file = yield* deviceFile;
      const window = yield* openDrafts(file);
      const { drafts, sql, stored, leave, images } = window;
      yield* sql`CREATE TRIGGER full BEFORE INSERT ON device_draft_images
        BEGIN SELECT RAISE(ABORT, 'the disk is full'); END`;
      yield* drafts.update(s1, typed("hello"));
      const [image] = yield* drafts.attach(s1, [png("a.png", "a")]);
      yield* stored;
      yield* sql`DROP TRIGGER full`;
      expect(yield* images).toStrictEqual([]);
      const last = leave();
      yield* window.close;
      const next = yield* openDrafts(file);
      for (const statement of last) yield* next.sql.unsafe(...statement.compile());
      yield* next.close;
      const later = yield* openDrafts(file);
      expect(yield* later.drafts.of(s1)).toMatchObject({ text: "hello", images: [image] });
      expect(yield* textOf(later, s1, image)).toBe("image/png: a");
    }).pipe(Effect.scoped),
  );

  it.effect("stores the draft of a session while that of another cannot be stored", () =>
    Effect.gen(function* () {
      const { drafts, sql, stored, rows } = yield* openDrafts(yield* deviceFile);
      yield* sql.unsafe(`CREATE TRIGGER stuck BEFORE INSERT ON device_drafts WHEN new.session = '${s1}'
        BEGIN SELECT RAISE(ABORT, 'the row is stuck'); END`);
      yield* drafts.update(s1, typed("hello"));
      yield* drafts.update(s2, typed("later"));
      yield* stored;
      expect(yield* rows).toStrictEqual([`${s2}{"text":"later","images":[],"messages":[]}`]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "costs a session only the draft that cannot be read, and none of the others, which stay when the window goes on",
    () =>
      Effect.gen(function* () {
        const file = yield* deviceFile;
        const first = yield* openDrafts(file);
        yield* first.drafts.update(s1, typed("hello"));
        yield* first.drafts.update(s2, typed("later"));
        yield* first.stored;
        for (const bad of ['{"text":123,"images":[],"messages":[]}', "no JSON"]) {
          yield* first.sql`DROP TRIGGER IF EXISTS device_drafts_updated`;
          yield* first.sql`UPDATE device_drafts SET draft = ${bad} WHERE session = ${s1}`;
          const next = yield* openDrafts(file);
          expect((yield* allOf(next))?.map(({ session, text }) => [session, text])).toStrictEqual([
            [s2, "later"],
          ]);
          yield* next.close;
        }
        const next = yield* openDrafts(file);
        yield* next.drafts.update(s1, typed("again"));
        yield* next.stored;
        yield* next.close;
        const last = yield* openDrafts(file);
        expect((yield* allOf(last))?.map(({ text }) => text).toSorted()).toStrictEqual([
          "again",
          "later",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("starts the window with no drafts when they cannot be read at all", () =>
    Effect.gen(function* () {
      const file = yield* deviceFile;
      const first = yield* openDrafts(file);
      yield* first.sql`DROP TABLE device_drafts`;
      yield* first.sql`CREATE TABLE device_drafts (other TEXT)`;
      yield* first.close;
      const next = yield* openDrafts(file);
      expect(yield* allOf(next)).toStrictEqual([]);
      yield* next.drafts.update(s1, typed("hello"));
      expect((yield* next.drafts.of(s1)).text).toBe("hello");
    }).pipe(Effect.scoped),
  );
});
