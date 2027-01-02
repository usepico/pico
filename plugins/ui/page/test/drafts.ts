// A window's drafts over a device database in a file, and what a test reads of both.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as Stream from "effect/Stream";
import { tempDir } from "@usepico/kernel/testing";
import { SessionId } from "@usepico/transcript/api";
import { type Draft, type DraftImage, Drafts } from "@usepico/ui/client";
import { DraftsLive, DraftStore, Leaving } from "@usepico/ui-page/front-end";
import { deviceDbAt } from "@usepico/ui-page/testing";

export const s1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1");
export const s2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T2");

export const png = (name: string, bytes: string) => new File([bytes], name, { type: "image/png" });

export const typed = (text: string) => (draft: Draft) => ({ ...draft, text });

export const deviceFile = Effect.map(tempDir, (dir) => `${dir}/device.db`);

// A window's Drafts over the device database in the file, until close. leave gives the statements the
// window hands the database worker as its page goes.
export const openDrafts = (file: string, pico = "a/") =>
  Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const database = yield* Layer.buildWithScope(Layer.orDie(deviceDbAt(file)), scope);
    let leave = (): ReadonlyArray<Statement.Statement<unknown>> => [];
    const context = yield* Layer.buildWithScope(
      DraftsLive.pipe(Layer.provideMerge(DraftStore.layer(pico))),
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
      written: Context.get(context, DraftStore).written,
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
        }>`SELECT (draft ->> 'session') || json_remove(draft, '$.session') AS draft FROM device_drafts`,
        (rows) => rows.map(({ draft }) => draft),
      ),
    };
  });

// Closes the window as a reload does: the worker still runs what the page handed it as it went.
export const reload = (window: Window, file: string) =>
  Effect.gen(function* () {
    const last = window.leave();
    yield* window.close;
    const database = yield* Layer.build(Layer.orDie(deviceDbAt(file)));
    const sql = Context.get(database, SqlClient.SqlClient);
    for (const statement of last) yield* sql.unsafe(...statement.compile());
  }).pipe(Effect.scoped);

export type Window = Effect.Success<ReturnType<typeof openDrafts>>;

export const textOf = ({ drafts }: Window, session: SessionId, image: DraftImage | undefined) =>
  Effect.gen(function* () {
    if (image === undefined) return "no image";
    const blob = yield* drafts.image(session, image.id);
    return blob === null ? null : `${blob.type}: ${yield* Effect.promise(() => blob.text())}`;
  });

export const allOf = ({ drafts }: Window) =>
  drafts.all.pipe(
    Stream.take(1),
    Stream.runCollect,
    Effect.map(([all]) => all),
  );

export const ids = (images: ReadonlyArray<DraftImage>) => images.map(({ id }) => id).toSorted();
