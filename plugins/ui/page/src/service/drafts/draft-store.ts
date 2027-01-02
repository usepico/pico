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
import type { ModelRef } from "@usepico/models/api";
import type { SessionId } from "@usepico/transcript/api";
import {
  changeEdit,
  type Draft,
  type DraftImage,
  DraftImageId,
  atHead,
  type Drafts,
  isBlank,
  isEmpty,
  isSending,
  type Move,
} from "@usepico/ui/client";
import { Leaving } from "../leaving.ts";
import { deviceDrafts, DraftId, type Held } from "./device-drafts.ts";
import { makeMove } from "./draft-move.ts";
import { bytesOf, emptyOf, found, imagesOf, type Unread } from "./left-behind.ts";

// The drafts over the device database, in the rows of pico, the shell's key prefix. Everyone reads the
// memory, which the rows follow, so a database that cannot be written costs only the next restart.
export class DraftStore extends Context.Service<
  DraftStore,
  Context.Service.Shape<typeof Drafts> & {
    // Waits until the session is no longer one that only this device knows, by a start or as discarded.
    readonly started: (session: SessionId) => Effect.Effect<void>;
    // The id the draft of a session has now, as Drafts.move gave it.
    readonly head: (session: SessionId) => Effect.Effect<SessionId>;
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
        const leaving = yield* Leaving;
        const stored = yield* Effect.catch(table.all, (error) =>
          Effect.as(Effect.logWarning("the stored drafts could not be read", error), []),
        );
        const held = new Map<DraftId, Held>(found(stored, isEmpty).map((each) => [each.id, each]));
        let lastModel = yield* Effect.catch(table.lastModel, (error) =>
          Effect.as(Effect.logWarning("the last chosen model could not be read", error), null),
        );
        // The row of each session a draft was given: it stays the row of the session's next draft, so that no
        // two rows are of one session.
        const ids = new Map<SessionId, DraftId>();
        // The sessions each row had, kept while the row holds nothing, so that an id still leads to the
        // draft's session after the draft was sent and emptied.
        const lineage = new Map<
          DraftId,
          { readonly session: SessionId; readonly earlier: ReadonlyArray<SessionId> | undefined }
        >();
        const learn = ({ id, draft }: Held) => {
          for (const session of [...(draft.earlier ?? []), draft.session]) ids.set(session, id);
          lineage.set(id, { session: draft.session, earlier: draft.earlier });
        };
        held.forEach(learn);
        const idOf = (session: SessionId) => ids.get(session) ?? DraftId.make(session);
        const resolve = (session: SessionId) => lineage.get(idOf(session))?.session ?? session;
        const blankOf = (session: SessionId): Draft => {
          const row = lineage.get(idOf(session));
          return {
            ...emptyOf(row?.session ?? session),
            ...(row?.earlier !== undefined && { earlier: row.earlier }),
          };
        };
        // The sessions whose blank draft was discarded: pico never had them, and a draft that begins again
        // makes them a draft with a start, not a session that left it.
        const blankDiscarded = new Set<SessionId>();
        const isDiscarded = (session: SessionId) => held.get(idOf(session))?.discarded === true;
        const draftOf = (session: SessionId) =>
          (isDiscarded(session) ? undefined : held.get(idOf(session))?.draft) ?? blankOf(session);
        const draftsThat = (discarded: boolean) =>
          [...held.values()].flatMap((each) => (each.discarded === discarded ? [each.draft] : []));
        // A slow reader gets the newest drafts, not each state before them.
        const newest = PubSub.sliding<ReadonlyArray<Draft>>({ capacity: 1, replay: 1 });
        const [shown, taken] = [yield* newest, yield* newest];
        const listeners = new Set<(drafts: ReadonlyArray<Draft>) => void>();
        const show = Effect.suspend(() => {
          const drafts = draftsThat(false);
          for (const listener of listeners) listener(drafts);
          return PubSub.publish(shown, drafts);
        });
        const showTaken = Effect.suspend(() => PubSub.publish(taken, draftsThat(true)));
        yield* Effect.andThen(show, showTaken);

        // Every draft, and the model chosen last, that the database does not hold yet as they are now, also
        // after a write that failed.
        const unwritten = new Map<DraftId, Held>();
        let unwrittenModel: { readonly model: ModelRef } | undefined;
        // The images whose bytes the database does not hold yet, each read as soon as it is attached: a
        // page that goes has no time to read one.
        const files = new Map<DraftImageId, Unread>();
        const texts = () => {
          const chosen = unwrittenModel;
          return [
            ...[...unwritten.values()].map((each) => ({
              key: each,
              statements: [table.save(each)],
              stored: () => {
                if (unwritten.get(each.id) === each) unwritten.delete(each.id);
              },
            })),
            ...(chosen === undefined
              ? []
              : [
                  {
                    key: chosen,
                    statements: [table.saveModel(chosen.model)],
                    stored: () => {
                      if (unwrittenModel === chosen) unwrittenModel = undefined;
                    },
                  },
                ]),
          ];
        };
        const readImages = () =>
          [...files].flatMap(([id, { draft, file, bytes }]) => {
            const read = bytes.pollUnsafe();
            return read !== undefined && Exit.isSuccess(read)
              ? [
                  {
                    key: id,
                    draft,
                    statements: [table.addImage(draft, id, file.type, read.value)],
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
          const tried = new Set<object | DraftImageId>();
          while (true) {
            const next =
              texts().find(({ key }) => !tried.has(key)) ??
              readImages().find(({ key, draft }) => !tried.has(key) && !unwritten.has(draft));
            if (next === undefined)
              return [...files.values()]
                .filter(({ draft, bytes }) => !bytes.pollUnsafe() && !unwritten.has(draft))
                .map(({ bytes }) => bytes);
            tried.add(next.key);
            yield* Effect.forEach(next.statements, (statement) => statement, {
              discard: true,
            }).pipe(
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
        yield* leaving.run(() =>
          [...texts(), ...readImages()].flatMap(({ statements }) => statements),
        );

        const hold = (each: Held) => {
          const wasDiscarded = held.get(each.id)?.discarded === true;
          learn(each);
          if (isEmpty(each.draft)) held.delete(each.id);
          else held.set(each.id, each);
          unwritten.set(each.id, each);
          Queue.offerUnsafe(writes, write);
          return wasDiscarded || each.discarded ? Effect.andThen(show, showTaken) : show;
        };

        // A late change from the tab of a discarded draft does nothing, or it would replace the draft that a
        // restore brings back. Nothing here waits, so a caller that sets what it shows next does both in the
        // task of the key.
        const change = (session: SessionId, to: (draft: Draft) => Draft) =>
          Effect.suspend(() => {
            const before = draftOf(session);
            if (isDiscarded(session)) return Effect.succeed(before);
            const draft = { ...to(before), session: before.session };
            if (draft.start !== null) blankDiscarded.delete(draft.session);
            const named = new Set(imagesOf(draft).map(({ id }) => id));
            for (const { id } of imagesOf(before)) if (!named.has(id)) files.delete(id);
            return Effect.as(hold({ id: idOf(session), draft, discarded: false }), draft);
          });

        const forget = (sessions: ReadonlyArray<SessionId>) =>
          queued(
            Effect.gen(function* () {
              const gone = sessions.filter(
                (session) => held.get(idOf(session))?.draft.session === session,
              );
              for (const session of gone) {
                for (const { id } of imagesOf(draftOf(session))) files.delete(id);
                held.delete(idOf(session));
                unwritten.delete(idOf(session));
              }
              yield* show;
              yield* table.forget(sessions);
            }),
          );

        const core: Omit<Context.Service.Shape<typeof Drafts>, "move" | "moves"> = {
          all: Stream.fromPubSub(shown),
          listen: (listener) =>
            Effect.acquireRelease(
              Effect.sync(() => {
                listeners.add(listener);
                listener(draftsThat(false));
              }),
              () => Effect.sync(() => void listeners.delete(listener)),
            ),
          of: (session) => Effect.sync(() => draftOf(session)),
          update: change,
          attach: (session, given, to) =>
            Effect.gen(function* () {
              const images: Array<DraftImage> = [];
              if (isDiscarded(session)) return images;
              for (const file of given) {
                const id = DraftImageId.make(SecureRandom.uuidV4Unsafe());
                const bytes = yield* bytesOf(file);
                files.set(id, { draft: idOf(session), file, bytes });
                bytes.addObserver(() => Queue.offerUnsafe(writes, write));
                images.push({ id, name: file.name });
              }
              yield* change(session, (draft) =>
                to === undefined
                  ? { ...draft, images: [...draft.images, ...images] }
                  : changeEdit(draft, to.place, (edit) => ({
                      ...edit,
                      images: [...edit.images, ...images],
                    })),
              );
              return images;
            }),
          image: (session, id) =>
            Effect.suspend(() => {
              if (!imagesOf(draftOf(session)).some((image) => image.id === id))
                return Effect.succeed(null);
              const image = files.get(id);
              return image !== undefined
                ? Effect.succeed(image.file)
                : Effect.catch(table.image(idOf(session), id), (error) =>
                    Effect.as(
                      Effect.logWarning("an image of a draft could not be read", error),
                      null,
                    ),
                  );
            }),
          begin: (session, workspace) =>
            change(session, (draft) => ({ ...draft, start: { workspace, model: lastModel } })),
          chose: (model) =>
            Effect.sync(() => {
              lastModel = model;
              unwrittenModel = { model };
              Queue.offerUnsafe(writes, write);
            }),
          discard: (session) =>
            Effect.suspend(() => {
              const draft = draftOf(session);
              if (draft.start === null || isSending(draft)) return Effect.succeed(false);
              const discarded = !isBlank(draft);
              if (!discarded) blankDiscarded.add(session);
              const id = idOf(session);
              held.delete(id);
              return hold({ id, draft: discarded ? draft : blankOf(session), discarded }).pipe(
                Effect.as(discarded),
              );
            }),
          restore: (session) =>
            Effect.suspend(() => {
              const each = held.get(idOf(session));
              if (each?.discarded !== true) return Effect.void;
              return hold({ ...each, discarded: false });
            }),
          discarded: Stream.fromPubSub(taken),
        };

        const moves = yield* PubSub.unbounded<Move>({ replay: Number.POSITIVE_INFINITY });
        for (const { draft } of held.values())
          for (const from of draft.earlier ?? [])
            PubSub.publishUnsafe(moves, { from, to: draft.session });
        const move = yield* makeMove({ table, held, moves, idOf, resolve, queued, hold });

        return DraftStore.of({
          ...atHead(resolve, { ...core, move, moves: Stream.fromPubSub(moves) }),
          started: (session) =>
            Stream.fromPubSub(shown).pipe(
              Stream.filter(
                () =>
                  (held.get(idOf(session))?.draft.start ?? null) === null &&
                  !blankDiscarded.has(resolve(session)),
              ),
              Stream.runHead,
              Effect.asVoid,
            ),
          head: (session) => Effect.sync(() => resolve(session)),
          forget,
          written,
        });
      }),
    );
}
