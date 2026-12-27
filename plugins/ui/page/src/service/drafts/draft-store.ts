import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Semaphore from "effect/Semaphore";
import * as Queue from "effect/Queue";
import type * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import type { ModelRef } from "@usepico/models/api";
import type { SessionId } from "@usepico/transcript/api";
import {
  type Draft,
  type DraftImage,
  DraftImageId,
  atHead,
  type Drafts,
  headOf,
  isBlank,
  isSending,
  type Move,
} from "@usepico/ui/client";
import { Leaving } from "../leaving.ts";
import { deviceDrafts, type Held, isEmpty } from "./device-drafts.ts";
import { emptyOf, imagesOf, leftBehind } from "./left-behind.ts";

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
        // A page that went while a move was under way may have stored the old id again beside the new one.
        const superseded = new Set(stored.flatMap(({ draft }) => draft.earlier ?? []));
        const strays = stored.flatMap(({ draft }) =>
          superseded.has(draft.session) ? [draft.session] : [],
        );
        if (strays.length > 0)
          yield* Effect.catch(table.forget(strays), (error) =>
            Effect.logWarning("a draft that was moved could not be removed", error),
          );
        const held = new Map<SessionId, Held>(
          stored
            .filter(({ draft }) => !superseded.has(draft.session))
            .map(leftBehind)
            .filter((draft) => !isEmpty(draft))
            .map((draft) => [draft.session, { draft, discarded: false }]),
        );
        let lastModel = yield* Effect.catch(table.lastModel, (error) =>
          Effect.as(Effect.logWarning("the last chosen model could not be read", error), null),
        );
        const resolve = (session: SessionId) =>
          headOf(
            [...held.values()].map(({ draft }) => draft),
            session,
          );
        const isDiscarded = (session: SessionId) => held.get(session)?.discarded === true;
        const draftOf = (session: SessionId) =>
          (isDiscarded(session) ? undefined : held.get(session)?.draft) ?? emptyOf(session);
        const draftsThat = (discarded: boolean) =>
          [...held.values()].flatMap((each) => (each.discarded === discarded ? [each.draft] : []));
        // A slow reader gets the newest drafts, not each state before them.
        const newest = PubSub.sliding<ReadonlyArray<Draft>>({ capacity: 1, replay: 1 });
        const [shown, taken] = [yield* newest, yield* newest];
        const show = Effect.suspend(() => PubSub.publish(shown, draftsThat(false)));
        const showTaken = Effect.suspend(() => PubSub.publish(taken, draftsThat(true)));
        yield* Effect.andThen(show, showTaken);

        // Every draft, and the model chosen last, that the database does not hold yet as they are now, also
        // after a write that failed.
        const unwritten = new Map<SessionId, Held>();
        let unwrittenModel: { readonly model: ModelRef } | undefined;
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
        const texts = () => {
          const chosen = unwrittenModel;
          return [
            ...[...unwritten].map(([session, each]) => ({
              key: each,
              statements: [table.save(each)],
              stored: () => {
                if (unwritten.get(session) === each) unwritten.delete(session);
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
          [...files].flatMap(([id, { session, file, bytes }]) => {
            const read = bytes.pollUnsafe();
            return read !== undefined && Exit.isSuccess(read)
              ? [
                  {
                    key: id,
                    session,
                    statements: [table.addImage(session, id, file.type, read.value)],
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
              readImages().find(({ key, session }) => !tried.has(key) && !unwritten.has(session));
            if (next === undefined)
              return [...files.values()]
                .filter(({ session, bytes }) => !bytes.pollUnsafe() && !unwritten.has(session))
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
          const { session } = each.draft;
          if (isEmpty(each.draft)) held.delete(session);
          else held.set(session, each);
          unwritten.set(session, each);
          Queue.offerUnsafe(writes, write);
          return show;
        };

        // A late change from the tab of a discarded draft does nothing, or it would replace the draft that a
        // restore brings back. Nothing here waits, so a caller that sets what it shows next does both in the
        // task of the key.
        const change = (session: SessionId, to: (draft: Draft) => Draft) =>
          Effect.suspend(() => {
            const before = draftOf(session);
            if (isDiscarded(session)) return Effect.succeed(before);
            const draft = { ...to(before), session: before.session };
            const named = new Set(imagesOf(draft).map(({ id }) => id));
            for (const { id } of imagesOf(before)) if (!named.has(id)) files.delete(id);
            return Effect.as(hold({ draft, discarded: false }), draft);
          });

        const forget = (sessions: ReadonlyArray<SessionId>) =>
          Effect.gen(function* () {
            for (const session of sessions) {
              for (const { id } of imagesOf(draftOf(session))) files.delete(id);
              held.delete(session);
              unwritten.delete(session);
            }
            yield* show;
            yield* queued(table.forget(sessions));
          });

        const core: Omit<Context.Service.Shape<typeof Drafts>, "move" | "moves"> = {
          all: Stream.fromPubSub(shown),
          of: (session) => Effect.sync(() => draftOf(session)),
          update: change,
          attach: (session, given) =>
            Effect.gen(function* () {
              const images: Array<DraftImage> = [];
              if (isDiscarded(session)) return images;
              for (const file of given) {
                const id = DraftImageId.make(SecureRandom.uuidV4Unsafe());
                const bytes = yield* Effect.promise(() => file.arrayBuffer()).pipe(
                  Effect.map((buffer) => new Uint8Array(buffer)),
                  Effect.tapCause((cause) =>
                    Effect.logWarning("an attached image could not be read", cause),
                  ),
                  Effect.forkDetach({ startImmediately: true }),
                );
                files.set(id, { session, file, bytes });
                bytes.addObserver(() => Queue.offerUnsafe(writes, write));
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
              held.delete(session);
              return hold({ draft: discarded ? draft : emptyOf(session), discarded }).pipe(
                Effect.andThen(showTaken),
                Effect.as(discarded),
              );
            }),
          restore: (session) =>
            Effect.suspend(() => {
              const each = held.get(session);
              if (each?.discarded !== true) return Effect.void;
              held.delete(session);
              return Effect.andThen(hold({ draft: each.draft, discarded: false }), showTaken);
            }),
          discarded: Stream.fromPubSub(taken),
        };

        const moves = yield* PubSub.unbounded<Move>({ replay: Number.POSITIVE_INFINITY });
        for (const { draft } of held.values())
          for (const from of draft.earlier ?? [])
            PubSub.publishUnsafe(moves, { from, to: draft.session });
        const mover = yield* Semaphore.make(1);
        // The database changes first, in one statement that also moves the images, and the draft in memory
        // in the same task of the write queue, so that no write of the old id runs between the two. A move the
        // device could not store leaves the draft where it was.
        const move = (from: SessionId, to: SessionId) =>
          mover.withPermits(1)(
            Effect.gen(function* () {
              if (held.get(from)?.discarded !== false) return resolve(from);
              yield* written;
              const before = held.get(from);
              if (before === undefined) return from;
              const earlier = [...(before.draft.earlier ?? []), from];
              const switchTo = () => {
                const latest = held.get(from)?.draft ?? before.draft;
                const moved = { draft: { ...latest, session: to, earlier }, discarded: false };
                held.delete(from);
                held.set(to, moved);
                unwritten.delete(from);
                unwritten.set(to, moved);
                for (const [id, image] of files)
                  if (image.session === from) files.set(id, { ...image, session: to });
                Queue.offerUnsafe(writes, write);
                PubSub.publishUnsafe(moves, { from, to });
              };
              const stored = yield* queued(
                table.move(from, { ...before.draft, session: to, earlier }).pipe(
                  Effect.map((rows) => rows.length === 1),
                  Effect.catchCause((cause) =>
                    Effect.as(Effect.logWarning("a draft could not be moved", cause), false),
                  ),
                  Effect.tap((done) => (done ? Effect.sync(switchTo) : Effect.void)),
                ),
              );
              if (!stored) return from;
              yield* show;
              return to;
            }),
          );

        return DraftStore.of({
          ...atHead(resolve, { ...core, move, moves: Stream.fromPubSub(moves) }),
          started: (session) =>
            Stream.fromPubSub(shown).pipe(
              Stream.filter(() => (held.get(resolve(session))?.draft.start ?? null) === null),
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
