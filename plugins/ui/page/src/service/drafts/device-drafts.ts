import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Struct from "effect/Struct";
import { ModelRef } from "@usepico/models/api";
import { SessionId } from "@usepico/transcript/api";
import { Draft, DraftImageId } from "@usepico/ui/client";
import draftTables from "./migrations/0001-drafts.ts";

// A draft as the window holds it. The row of a discarded one stays, with its images, until the next
// window starts, so that a restore only has to store it as a draft again.
export interface Held {
  readonly draft: Draft;
  readonly discarded: boolean;
}

const DraftJson = Schema.fromJsonString(
  Schema.Struct({
    ...Struct.omit(Draft.fields, ["session"]),
    discarded: Schema.optionalKey(Schema.Boolean),
  }),
);
const encodeDraft = Schema.encodeSync(DraftJson);
const encodeSessions = Schema.encodeSync(Schema.fromJsonString(Schema.Array(SessionId)));
const decodeRow = Schema.decodeUnknownEffect(
  Schema.Struct({
    session: SessionId,
    draft: DraftJson,
    stored: Schema.fromJsonString(Schema.Array(DraftImageId)),
  }),
);
const decodeImages = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ type: Schema.String, bytes: Schema.instanceOf(Uint8Array) })),
);

const ModelJson = Schema.fromJsonString(ModelRef);
const encodeModel = Schema.encodeSync(ModelJson);
const decodeModels = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ model: ModelJson })));

export const isEmpty = ({ start, text, images, messages }: Draft) =>
  start === null && text === "" && images.length === 0 && messages.length === 0;

const over = (sql: SqlClient.SqlClient, pico: string) => {
  // The one statement that stores the draft as it is now.
  const save = ({ draft, discarded }: Held) =>
    isEmpty(draft)
      ? sql`DELETE FROM device_drafts WHERE pico = ${pico} AND session = ${draft.session}`
      : sql`
          INSERT INTO device_drafts (pico, session, draft)
          VALUES (${pico}, ${draft.session}, ${encodeDraft(discarded ? { ...draft, discarded } : draft)})
          ON CONFLICT (pico, session) DO UPDATE SET draft = excluded.draft
        `;
  return {
    save,
    // Each draft that can be read, with the ids of its images whose bytes are here. Those the last window
    // discarded leave the device first.
    all: sql`
    DELETE FROM device_drafts
    WHERE pico = ${pico} AND CASE WHEN json_valid(draft) THEN draft ->> 'discarded' END
  `.pipe(
      Effect.catch((error) =>
        Effect.logWarning("the discarded drafts could not be removed", error),
      ),
      Effect.andThen(sql`
    SELECT session, draft, (
      SELECT json_group_array(image) FROM device_draft_images AS images
      WHERE images.pico = device_drafts.pico AND images.session = device_drafts.session
    ) AS stored
    FROM device_drafts WHERE pico = ${pico}
  `),
      Effect.flatMap((rows) => Effect.partition(rows, (row) => decodeRow(row))),
      Effect.tap(([, unread]) =>
        Effect.forEach(unread, (error) =>
          Effect.logWarning("a stored draft could not be read", error),
        ),
      ),
      Effect.map(([read]) =>
        read.flatMap(({ session, draft: { discarded, ...draft }, stored }) =>
          discarded === true ? [] : [{ draft: { session, ...draft }, stored }],
        ),
      ),
    ),
    // The statements that move the stored draft of from, and its images, to the session of the draft and
    // then store the draft as it is now; a page that goes between the two leaves the draft moved.
    move: (from: SessionId, held: Held) => [
      sql`
      UPDATE device_drafts SET session = ${held.draft.session}, draft = ${encodeDraft(held.draft)}
      WHERE pico = ${pico} AND session = ${from}
    `,
      save(held),
    ],
    // The page that goes adds an image again that a write under way may have added.
    addImage: (session: SessionId, image: DraftImageId, type: string, bytes: Uint8Array) => sql`
    INSERT INTO device_draft_images (pico, session, image, type, bytes)
    VALUES (${pico}, ${session}, ${image}, ${type}, ${bytes})
    ON CONFLICT DO NOTHING
  `,
    image: (session: SessionId, image: DraftImageId) =>
      sql`
      SELECT type, bytes FROM device_draft_images
      WHERE pico = ${pico} AND session = ${session} AND image = ${image}
    `.pipe(
        Effect.flatMap(decodeImages),
        Effect.map(([row]) =>
          row === undefined ? null : new Blob([row.bytes], { type: row.type }),
        ),
      ),
    lastModel: sql`SELECT model FROM device_last_models WHERE pico = ${pico}`.pipe(
      Effect.flatMap(decodeModels),
      Effect.map(([row]) => row?.model ?? null),
    ),
    saveModel: (model: ModelRef) => sql`
    INSERT INTO device_last_models (pico, model) VALUES (${pico}, ${encodeModel(model)})
    ON CONFLICT (pico) DO UPDATE SET model = excluded.model
  `,
    forget: (sessions: ReadonlyArray<SessionId>) => sql`
    DELETE FROM device_drafts
    WHERE pico = ${pico} AND session IN (SELECT value FROM json_each(${encodeSessions(sessions)}))
  `,
  };
};

// The drafts the device holds for one pico, with their images in rows of their own, so that storing a
// text writes no image again.
export const deviceDrafts = (pico: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    // Without its tables every call fails, and the drafts stay in memory.
    yield* Effect.catch(draftTables, (error) =>
      Effect.logWarning("this device cannot store drafts", error),
    );
    return over(sql, pico);
  });
