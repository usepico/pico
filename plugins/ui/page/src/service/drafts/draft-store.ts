import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import type * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import type { SessionId } from "@usepico/transcript/api";
import {
  type Draft,
  type DraftImage,
  DraftImageId,
  DraftMessageState,
  type Drafts,
} from "@usepico/ui/client";
import { Leaving } from "../leaving.ts";
import { deviceDrafts, isEmpty } from "./device-drafts.ts";

const emptyOf = (session: SessionId): Draft => ({ session, text: "", images: [], messages: [] });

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
    // Removes the drafts of sessions pico deleted.
    readonly forget: (sessions: ReadonlyArray<SessionId>) => Effect.Effect<void, SqlError.SqlError>;
  }
>()("pico/ui-page/DraftStore") {
  static readonly layer = (pico: string) =>
    Layer.effect(
      DraftStore,
      Effect.gen(function* () {
        const table = yield* deviceDrafts(pico);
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
        const draftOf = (session: SessionId) => drafts.get(session) ?? emptyOf(session);
        // A slow reader gets the newest drafts, not each state before them.
        const shown = yield* PubSub.sliding<ReadonlyArray<Draft>>({ capacity: 1, replay: 1 });
        const show = Effect.suspend(() => PubSub.publish(shown, [...drafts.values()]));
        yield* show;

        // Every draft whose newest state or images the database does not hold yet, also after a write
        // that failed.
        const unwritten = new Map<SessionId, Draft>();
        // The images whose bytes the database does not hold yet, each read as soon as it is attached: a
        // page that goes has no time to read one.
        const files = new Map<
          DraftImageId,
          { readonly file: File; readonly bytes: Fiber.Fiber<Uint8Array> }
        >();

        // One write at a time, in the order of the changes.
        const writes = yield* Queue.unbounded<Effect.Effect<unknown>>();
        yield* Queue.take(writes).pipe(Effect.flatten, Effect.forever, Effect.forkScoped);
        const store = (draft: Draft) =>
          Effect.gen(function* () {
            yield* table.save(draft);
            for (const { id } of imagesOf(draft)) {
              const image = files.get(id);
              if (image === undefined) continue;
              const bytes = yield* Fiber.join(image.bytes);
              yield* table.addImage(draft.session, id, image.file.type, bytes);
              files.delete(id);
            }
            if (unwritten.get(draft.session) === draft) unwritten.delete(draft.session);
          });
        // Stores the newest state, so the writes of the changes made meanwhile find nothing to do.
        const write = Effect.gen(function* () {
          for (const draft of unwritten.values())
            yield* Effect.catchCause(store(draft), (cause) =>
              Effect.logWarning("a draft could not be stored", cause),
            );
        });
        const addRead = (draft: Draft) =>
          imagesOf(draft).flatMap(({ id }) => {
            const image = files.get(id);
            const read = image?.bytes.pollUnsafe();
            return image !== undefined && read !== undefined && Exit.isSuccess(read)
              ? [table.addImage(draft.session, id, image.file.type, read.value)]
              : [];
          });
        // Every text goes ahead of the images, which take the worker longer.
        yield* leaving.run(() => {
          const last = [...unwritten.values()];
          return [...last.map(table.save), ...last.flatMap(addRead)];
        });

        // Nothing here waits, so a caller that sets what it shows next does both in the task of the key.
        const change = (session: SessionId, to: (draft: Draft) => Draft) =>
          Effect.suspend(() => {
            const before = draftOf(session);
            const draft = { ...to(before), session };
            const named = new Set(imagesOf(draft).map(({ id }) => id));
            for (const { id } of imagesOf(before)) if (!named.has(id)) files.delete(id);
            if (isEmpty(draft)) drafts.delete(session);
            else drafts.set(session, draft);
            unwritten.set(session, draft);
            Queue.offerUnsafe(writes, write);
            return Effect.as(show, draft);
          });

        const forget = (sessions: ReadonlyArray<SessionId>) =>
          Effect.gen(function* () {
            for (const session of sessions) {
              for (const { id } of imagesOf(draftOf(session))) files.delete(id);
              drafts.delete(session);
              unwritten.delete(session);
            }
            yield* show;
            const done = yield* Deferred.make<void, SqlError.SqlError>();
            yield* Queue.offer(writes, Deferred.into(Effect.asVoid(table.forget(sessions)), done));
            yield* Deferred.await(done);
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
                const bytes = yield* Effect.promise(() => file.arrayBuffer()).pipe(
                  Effect.map((buffer) => new Uint8Array(buffer)),
                  Effect.forkDetach({ startImmediately: true }),
                );
                files.set(id, { file, bytes });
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
          forget,
        });
      }),
    );
}
