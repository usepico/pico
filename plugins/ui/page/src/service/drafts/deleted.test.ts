import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { InputId } from "@usepico/loop/api";
import { composerDrafts, sendDouble } from "@usepico/composer-ui/testing";
import { s1 } from "@usepico/conversation-ui/testing";
import { SessionId } from "@usepico/transcript/api";
import { WorkspaceId } from "@usepico/workspaces/api";
import { Daemon, type Draft, DraftMessageState, Drafts } from "@usepico/ui/client";
import { deviceDbAt } from "@usepico/ui-page/testing";
import { makePico, openWindow, quiet, s2, until, withSessions } from "../../../test/entries.ts";

const workspace = WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W1");
const inputId = InputId.make("01KDVDNAZ9GMVY4WD7SY5WV001");
const wiped = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T8");
const never = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T9");

const png = new File(["bytes"], "a.png", { type: "image/png" });
const typed = (text: string) => (draft: Draft) => ({ ...draft, text });

// A device that has s1 and s2 from a window now closed, and pico, still running.
const device = Effect.gen(function* () {
  const pico = yield* makePico;
  const server = yield* pico.start;
  yield* withSessions(pico, s1);
  const database = yield* Layer.build(deviceDbAt());
  const sql = Context.get(database, SqlClient.SqlClient);
  const open = openWindow(pico, Layer.succeedContext(database));
  const sessionsIn = (table: string) =>
    Effect.map(
      sql.unsafe<{ readonly session: string }>(`SELECT session FROM ${table} ORDER BY session`),
      (rows) => rows.map(({ session }) => session),
    );
  return {
    pico,
    server,
    sql,
    open,
    drafts: sessionsIn("device_drafts"),
    images: sessionsIn("device_draft_images"),
    sessions: sessionsIn("device_sessions"),
  };
});

type Window = Effect.Success<ReturnType<typeof openWindow>>;

const holds = <E>(read: Effect.Effect<ReadonlyArray<string>, E>, count: number) =>
  Effect.repeat(Effect.andThen(quiet, read), {
    until: (rows) => rows.length === count,
    times: 100,
  });

const draftIn = ({ drafts }: Window, session: SessionId) =>
  Effect.andThen(drafts.update(session, typed("hello")), drafts.attach(session, [png]));

describe("the draft of a deleted session", () => {
  it.effect(
    "leaves the device with its image, when the session goes in an open window, when it went while the window was closed, and when this device never got its content; one with a start stays, as pico never had its session",
    () =>
      Effect.gen(function* () {
        const { pico, open, drafts, images } = yield* device;
        const window = yield* open;
        const one = yield* window.read(window.entries.of(s1));
        const two = yield* window.read(window.entries.of(s2));
        yield* window.drafts.begin(never, workspace);
        yield* draftIn(window, never);
        const unborn = yield* window.read(window.entries.of(never));
        yield* until("both sessions", () => one.seen.length > 0 && two.seen.length > 0);
        yield* draftIn(window, wiped);
        for (const session of [s1, s2]) yield* draftIn(window, session);
        expect(yield* holds(images, 3)).toStrictEqual([s1, s2, never]);

        yield* pico.remove(s1);
        expect(yield* holds(images, 2)).toStrictEqual([s2, never]);
        expect(yield* drafts).toStrictEqual([s2, never]);
        expect((yield* window.drafts.of(s1)).text).toBe("");
        expect(unborn).toMatchObject({ seen: [], ended: [] });
        yield* window.close;

        yield* pico.remove(s2);
        const next = yield* open;
        expect((yield* next.drafts.of(s2)).text).toBe("hello");
        expect(yield* holds(drafts, 1)).toStrictEqual([never]);
        expect(yield* images).toStrictEqual([never]);
        expect((yield* next.drafts.of(s2)).text).toBe("");
        expect((yield* next.drafts.of(never)).text).toBe("hello");
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "is asked about only once pico has the session, so the draft of a first message on its way stays",
    () =>
      Effect.gen(function* () {
        const { pico, open } = yield* device;
        const window = yield* open;
        yield* window.linked("Connected");
        yield* window.drafts.begin(never, workspace);
        yield* window.drafts.update(never, (draft) => ({
          ...draft,
          messages: [{ id: inputId, text: "hi", images: [], state: DraftMessageState.Sending() }],
        }));
        const early = yield* window.read(window.entries.of(s1));
        yield* until("s1", () => early.seen.length > 0);
        const asked = () => window.asked("gone").map((input) => JSON.stringify(input));
        expect(asked().some((each) => each.includes(never))).toBe(false);
        yield* pico.create(never);
        yield* window.drafts.update(never, (draft) => ({ ...draft, start: null }));
        yield* until("the question", () => asked().some((each) => each.includes(never)));
        yield* quiet;
        expect((yield* window.drafts.of(never)).messages).toHaveLength(1);
        yield* pico.remove(never);
        yield* until("the end", () =>
          window.received("gone").some((each) => JSON.stringify(each).includes(never)),
        );
        yield* quiet;
        expect((yield* window.drafts.of(never)).messages).toStrictEqual([]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "stays away when a message of it fails after the deletion, and its id can have a draft again once pico has a session with it",
    () =>
      Effect.gen(function* () {
        const { pico, open, drafts, sessions } = yield* device;
        const window = yield* open;
        const one = yield* window.read(window.entries.of(s1));
        yield* until("s1", () => one.seen.length > 0);
        const daemon = sendDouble();
        const answer = yield* daemon.holdSendNext;
        yield* daemon.answerNext({ _tag: "NoSession" });
        const composer = yield* composerDrafts.pipe(
          Effect.provideService(Drafts, window.drafts),
          Effect.provideService(
            Daemon,
            Daemon.of({ call: daemon.call, subscribe: () => Effect.die("no action") as never }),
          ),
        );
        yield* composer.type(s1, "hello");
        yield* composer.submit(s1);
        yield* until("the send", () => daemon.sent.length === 1);
        expect(yield* holds(drafts, 1)).toStrictEqual([s1]);

        yield* pico.remove(s1);
        yield* until("the end", () => one.ended.length > 0);
        expect(yield* holds(drafts, 0)).toStrictEqual([]);
        const later = yield* window.read(window.drafts.all);
        yield* answer;
        yield* quiet;
        expect(later.seen.flat()).toStrictEqual([]);
        const empty = { session: s1, start: null, text: "", images: [], messages: [] };
        expect([yield* window.drafts.of(s1), composer.shown(s1)]).toStrictEqual([empty, empty]);
        expect([yield* drafts, yield* sessions]).toStrictEqual([[], []]);

        yield* one.leave;
        yield* pico.create(s1);
        yield* composer.type(s1, "again");
        expect(yield* holds(drafts, 1)).toStrictEqual([s1]);
        expect(composer.shown(s1).text).toBe("again");
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "keeps the session's row while it cannot be removed, so the next connection asks for the session and removes both",
    () =>
      Effect.gen(function* () {
        const { pico, sql, open, drafts, sessions } = yield* device;
        const window = yield* open;
        const one = yield* window.read(window.entries.of(s1));
        yield* until("s1", () => one.seen.length > 0);
        yield* draftIn(window, s1);
        yield* holds(drafts, 1);
        yield* sql`CREATE TRIGGER stuck BEFORE DELETE ON device_drafts
          BEGIN SELECT RAISE(ABORT, 'the disk is full'); END`;
        yield* pico.remove(s1);
        yield* until("the end", () => one.ended.length > 0);
        yield* quiet;
        expect([yield* drafts, yield* sessions]).toStrictEqual([[s1], [s1]]);
        yield* window.close;
        yield* sql`DROP TRIGGER stuck`;
        const next = yield* open;
        expect(yield* holds(drafts, 0)).toStrictEqual([]);
        expect(yield* holds(sessions, 0)).toStrictEqual([]);
        expect(next.asked("gone")).toStrictEqual([{ sessions: [s1] }]);
      }).pipe(Effect.scoped),
    30_000,
  );
});
