import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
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
    // Removes the drafts of sessions pico deleted, for good: a later change of one does nothing.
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
        let drafts: ReadonlyMap<SessionId, Draft> = new Map(
          stored
            .map(leftBehind)
            .filter((draft) => !isEmpty(draft))
            .map((draft) => [draft.session, draft]),
        );
        const draftOf = (session: SessionId) => drafts.get(session) ?? emptyOf(session);
        const shown = yield* PubSub.unbounded<ReadonlyArray<Draft>>({ replay: 1 });
        const show = (next: ReadonlyMap<SessionId, Draft>) => {
          drafts = next;
          PubSub.publishUnsafe(shown, [...next.values()]);
        };
        show(drafts);

        // Every draft whose newest state the database has not confirmed.
        const unwritten = new Map<SessionId, Draft>();
        // The images whose bytes the database does not hold yet.
        const files = new Map<DraftImageId, File>();
        const deleted = new Set<SessionId>();

        // One write at a time, in the order of the changes.
        const writes = yield* Queue.unbounded<Effect.Effect<unknown, SqlError.SqlError>>();
        yield* Queue.take(writes).pipe(
          Effect.flatten,
          Effect.catchCause((cause) => Effect.logWarning("a draft could not be stored", cause)),
          Effect.forever,
          Effect.forkScoped,
        );
        // Stores the newest state, so the writes of the changes made meanwhile find nothing to do.
        const write = (session: SessionId) =>
          Effect.gen(function* () {
            const draft = unwritten.get(session);
            if (draft === undefined) return;
            yield* table.save(draft).pipe(
              Effect.ensuring(
                Effect.sync(() => {
                  if (unwritten.get(session) === draft) unwritten.delete(session);
                }),
              ),
            );
            for (const { id } of imagesOf(draft)) {
              const file = files.get(id);
              if (file === undefined) continue;
              const bytes = yield* Effect.promise(() => file.arrayBuffer());
              yield* table.addImage(session, id, file.type, new Uint8Array(bytes));
              files.delete(id);
            }
          });
        yield* leaving.run(() => [...unwritten.values()].map(table.save));

        // Nothing here waits, so a caller that sets what it shows next does both in the task of the key.
        const change = (session: SessionId, to: (draft: Draft) => Draft): Draft => {
          if (deleted.has(session)) return emptyOf(session);
          const before = draftOf(session);
          const draft = to(before);
          const named = new Set(imagesOf(draft).map(({ id }) => id));
          for (const { id } of imagesOf(before)) if (!named.has(id)) files.delete(id);
          const next = new Map(drafts);
          if (isEmpty(draft)) next.delete(session);
          else next.set(session, draft);
          show(next);
          unwritten.set(session, draft);
          Queue.offerUnsafe(writes, write(session));
          return draft;
        };

        const forget = (sessions: ReadonlyArray<SessionId>) =>
          Effect.gen(function* () {
            const next = new Map(drafts);
            for (const session of sessions) {
              deleted.add(session);
              next.delete(session);
            }
            show(next);
            const done = yield* Deferred.make<void, SqlError.SqlError>();
            yield* Queue.offer(writes, Deferred.into(Effect.asVoid(table.forget(sessions)), done));
            yield* Deferred.await(done);
          });

        return DraftStore.of({
          all: Stream.fromPubSub(shown),
          of: (session) => Effect.sync(() => draftOf(session)),
          update: (session, to) => Effect.sync(() => change(session, to)),
          attach: (session, given) =>
            Effect.sync(() => {
              const images = given.map((file) => {
                const id = DraftImageId.make(SecureRandom.uuidV4Unsafe());
                files.set(id, file);
                return { id, name: file.name };
              });
              change(session, (draft) => ({ ...draft, images: [...draft.images, ...images] }));
              return images;
            }),
          image: (session, id) =>
            Effect.suspend(() => {
              const file = files.get(id);
              return file !== undefined
                ? Effect.succeed(file)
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
