import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import { ModelRef } from "@usepico/models/api";
import type { SessionId } from "@usepico/transcript/api";
import {
  type Draft,
  type DraftImage,
  DraftImageId,
  DraftMessageState,
  type Drafts,
  isBlank,
} from "@usepico/ui/client";
import { Leaving } from "../leaving.ts";
import { deviceDrafts, isEmpty } from "./device-drafts.ts";

const emptyOf = (session: SessionId): Draft => ({
  session,
  start: null,
  text: "",
  images: [],
  messages: [],
});

const modelKey = "pico/ui/model";
const ModelJson = Schema.fromJsonString(ModelRef);

const imagesOf = ({ images, messages }: Draft) => [
  ...images,
  ...messages.flatMap((message) => message.images),
];

// A draft as the window that wrote it left it: its sends ended with it, and an image whose bytes it
// had not stored is lost.
const leftBehind = ({
  draft,
  stored,
}: {
  readonly draft: Draft;
  readonly stored: ReadonlyArray<DraftImageId>;
}): Draft => {
  const here = (images: ReadonlyArray<DraftImage>) =>
    images.filter(({ id }) => stored.includes(id));
  return {
    ...draft,
    images: here(draft.images),
    messages: draft.messages
      .map((message) => ({
        ...message,
        images: here(message.images),
        state: message.state._tag === "Sending" ? DraftMessageState.Interrupted() : message.state,
      }))
      .filter(({ text, images }) => text !== "" || images.length > 0),
  };
};

// The drafts over the device database, in the rows of pico, the shell's key prefix. Everyone reads the
// memory, which the rows follow, so a database that cannot be written costs only the next restart.
export class DraftStore extends Context.Service<
  DraftStore,
  Context.Service.Shape<typeof Drafts> & {
    // Waits until the session is no longer one that only this device knows, by a start or as discarded.
    readonly started: (session: SessionId) => Effect.Effect<void>;
    // Removes the drafts of sessions pico deleted.
    readonly forget: (sessions: ReadonlyArray<SessionId>) => Effect.Effect<void, SqlError.SqlError>;
    // Ends once each draft and image was written, those that failed before included, and the model
    // chosen last. A write that fails now does not hold it up: a full disk seldom clears while a window
    // closes.
    readonly written: Effect.Effect<void>;
  }
>()("pico/ui-page/DraftStore") {
  static readonly layer = (pico: string) =>
    Layer.effect(
      DraftStore,
      Effect.gen(function* () {
        const table = yield* deviceDrafts(pico);
        const values = KeyValueStore.prefix(yield* KeyValueStore.KeyValueStore, pico);
        const leaving = yield* Leaving;
        const stored = yield* Effect.catch(table.all, (error) =>
          Effect.as(Effect.logWarning("the stored drafts could not be read", error), []),
        );
        const drafts = new Map<SessionId, Draft>(
          stored
            .map(leftBehind)
            .filter((draft) => !isEmpty(draft))
            .map((draft) => [draft.session, draft]),
        );
        const discarded = new Map<SessionId, Draft>();
        let lastModel = yield* values.get(modelKey).pipe(
          Effect.flatMap((json) =>
            json === undefined ? Effect.succeed(null) : Schema.decodeEffect(ModelJson)(json),
          ),
          Effect.catch((error) =>
            Effect.as(Effect.logWarning("the last chosen model could not be read", error), null),
          ),
        );
        const draftOf = (session: SessionId) => drafts.get(session) ?? emptyOf(session);
        // A slow reader gets the newest drafts, not each state before them.
        const newest = PubSub.sliding<ReadonlyArray<Draft>>({ capacity: 1, replay: 1 });
        const [shown, taken] = [yield* newest, yield* newest];
        const show = Effect.suspend(() => PubSub.publish(shown, [...drafts.values()]));
        const showTaken = Effect.suspend(() => PubSub.publish(taken, [...discarded.values()]));
        yield* Effect.andThen(show, showTaken);

        // Every draft whose newest state the database does not hold yet, also after a write that failed.
        const unwritten = new Map<SessionId, Draft>();
        // The images whose bytes the database does not hold yet, each read as soon as it is attached: a
        // page that goes has no time to read one.
        const files = new Map<
          DraftImageId,
          {
            readonly session: SessionId;
            readonly file: File;
            readonly bytes: Fiber.Fiber<Uint8Array>;
          }
        >();
        // Without those a discarded draft keeps for its restore.
        const toStore = () => [...files].filter(([, { session }]) => !discarded.has(session));
        const keep = (session: SessionId, id: DraftImageId, file: File): Effect.Effect<void> =>
          Effect.promise(() => file.arrayBuffer()).pipe(
            Effect.map((buffer) => new Uint8Array(buffer)),
            Effect.tapCause((cause) =>
              Effect.logWarning("an attached image could not be read", cause),
            ),
            Effect.forkDetach({ startImmediately: true }),
            Effect.map((bytes) => {
              files.set(id, { session, file, bytes });
              bytes.addObserver(() => Queue.offerUnsafe(writes, write));
            }),
          );
        // The row of a discarded draft takes its images along, which a restore needs.
        const keepDiscarded = ({ session }: Draft) =>
          Effect.suspend(() =>
            Effect.forEach(imagesOf(discarded.get(session) ?? emptyOf(session)), ({ id, name }) =>
              Effect.gen(function* () {
                const image = files.has(id) ? null : yield* table.image(session, id);
                if (image !== null)
                  yield* keep(session, id, new File([image], name, { type: image.type }));
              }),
            ),
          );
        const texts = () =>
          [...unwritten.values()].map((draft) => ({
            key: draft,
            before: keepDiscarded(draft),
            statement: table.save(draft),
            stored: () => {
              if (unwritten.get(draft.session) === draft) unwritten.delete(draft.session);
            },
          }));
        const readImages = () =>
          toStore().flatMap(([id, { session, file, bytes }]) => {
            const read = bytes.pollUnsafe();
            return read !== undefined && Exit.isSuccess(read)
              ? [
                  {
                    key: id,
                    session,
                    before: Effect.void,
                    statement: table.addImage(session, id, file.type, read.value),
                    stored: () => void files.delete(id),
                  },
                ]
              : [];
          });

        // One write at a time, in the order of the changes.
        const writes = yield* Queue.unbounded<Effect.Effect<unknown>>();
        yield* Queue.take(writes).pipe(Effect.flatten, Effect.forever, Effect.forkScoped);
        const queued = <A, E>(write: Effect.Effect<A, E>) =>
          Effect.gen(function* () {
            const done = yield* Deferred.make<A, E>();
            yield* Queue.offer(writes, Deferred.into(write, done));
            return yield* Deferred.await(done);
          });
        // Tries each text and image once, the newest state of a draft, so the writes of the changes made
        // meanwhile find nothing to do. A text goes ahead of the images, which take the worker longer, and
        // an image waits for its draft, or the database would keep bytes nothing names. Gives the reads its
        // last look found under way, of the images that could be stored once read.
        const write = Effect.gen(function* () {
          const tried = new Set<Draft | DraftImageId>();
          while (true) {
            const next =
              texts().find(({ key }) => !tried.has(key)) ??
              readImages().find(({ key, session }) => !tried.has(key) && !unwritten.has(session));
            if (next === undefined)
              return toStore()
                .filter(([, { session, bytes }]) => !bytes.pollUnsafe() && !unwritten.has(session))
                .map(([, { bytes }]) => bytes);
            tried.add(next.key);
            yield* next.before.pipe(
              Effect.andThen(next.statement),
              Effect.andThen(Effect.sync(next.stored)),
              Effect.catchCause((cause) => Effect.logWarning("a draft could not be stored", cause)),
            );
          }
        });
        const written: Effect.Effect<void> = Effect.gen(function* () {
          const reads = yield* queued(write);
          if (reads.length === 0) return;
          yield* Fiber.awaitAll(reads);
          yield* written;
        });
        yield* leaving.run(() => [...texts(), ...readImages()].map(({ statement }) => statement));

        const enqueue = (draft: Draft) => {
          unwritten.set(draft.session, draft);
          Queue.offerUnsafe(writes, write);
          return show;
        };

        // Nothing here waits, so a caller that sets what it shows next does both in the task of the key.
        const change = (session: SessionId, to: (draft: Draft) => Draft) =>
          Effect.suspend(() => {
            const before = draftOf(session);
            const draft = { ...to(before), session };
            const named = new Set(imagesOf(draft).map(({ id }) => id));
            for (const { id } of imagesOf(before)) if (!named.has(id)) files.delete(id);
            if (isEmpty(draft)) drafts.delete(session);
            else drafts.set(session, draft);
            return Effect.as(enqueue(draft), draft);
          });

        const forget = (sessions: ReadonlyArray<SessionId>) =>
          Effect.gen(function* () {
            for (const session of sessions) {
              for (const { id } of imagesOf(draftOf(session))) files.delete(id);
              drafts.delete(session);
              unwritten.delete(session);
            }
            yield* show;
            yield* queued(table.forget(sessions));
          });

        return DraftStore.of({
          all: Stream.fromPubSub(shown),
          of: (session) => Effect.sync(() => draftOf(session)),
          update: change,
          attach: (session, given) =>
            Effect.gen(function* () {
              const images: Array<DraftImage> = [];
              for (const file of given) {
                const id = DraftImageId.make(SecureRandom.uuidV4Unsafe());
                yield* keep(session, id, file);
                images.push({ id, name: file.name });
              }
              yield* change(session, (draft) => ({
                ...draft,
                images: [...draft.images, ...images],
              }));
              return images;
            }),
          image: (session, id) =>
            Effect.suspend(() => {
              if (!imagesOf(draftOf(session)).some((image) => image.id === id))
                return Effect.succeed(null);
              const image = files.get(id);
              return image !== undefined
                ? Effect.succeed(image.file)
                : Effect.catch(table.image(session, id), (error) =>
                    Effect.as(
                      Effect.logWarning("an image of a draft could not be read", error),
                      null,
                    ),
                  );
            }),
          begin: (session, workspace) =>
            change(session, (draft) => ({ ...draft, start: { workspace, model: lastModel } })),
          chose: (model) =>
            Effect.suspend(() => {
              lastModel = model;
              return Queue.offer(
                writes,
                Schema.encodeEffect(ModelJson)(model).pipe(
                  Effect.flatMap((json) => values.set(modelKey, json)),
                  Effect.catch((error) =>
                    Effect.logWarning("the last chosen model could not be stored", error),
                  ),
                ),
              );
            }),
          discard: (session) =>
            Effect.suspend(() => {
              const draft = draftOf(session);
              if (draft.start === null) return Effect.void;
              drafts.delete(session);
              if (!isBlank(draft)) discarded.set(session, draft);
              return Effect.andThen(showTaken, enqueue(emptyOf(session)));
            }),
          restore: (session) =>
            Effect.suspend(() => {
              const draft = discarded.get(session);
              if (draft === undefined) return Effect.void;
              discarded.delete(session);
              drafts.set(session, draft);
              return Effect.andThen(showTaken, enqueue(draft));
            }),
          discarded: Stream.fromPubSub(taken),
          started: (session) =>
            Stream.fromPubSub(shown).pipe(
              Stream.filter(() => draftOf(session).start === null && !discarded.has(session)),
              Stream.runHead,
              Effect.asVoid,
            ),
          forget,
          written,
        });
      }),
    );
}
