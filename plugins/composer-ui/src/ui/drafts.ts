import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Scheduler from "effect/Scheduler";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Command from "effect/ui/Command";
import * as UiAtom from "effect/ui/UiAtom";
import * as UiSchema from "effect/ui/UiSchema";
import { InputId } from "@usepico/loop/api";
import { type Seq, SessionId } from "@usepico/transcript/api";
import {
  type Draft,
  type DraftImage,
  DraftImageId,
  type DraftMessage,
  Drafts,
} from "@usepico/ui/client";
import { newUlid } from "@usepico/ulid";
import { isImage, notAnImage, notAttached } from "./attaching.ts";
import { fail, isEmpty, retry, submit, withoutImage, withoutMessage } from "./draft.ts";
import { makeSend } from "./sending.ts";
import { makeStart, startListed } from "./starting.ts";
import { makeUpload } from "./uploads.ts";

const Files = Schema.Array(Schema.instanceOf(File));

export const changes = {
  Typed: { text: Schema.String },
  Attached: { files: Files },
  Removed: { id: DraftImageId },
  Submitted: {},
  Retried: { id: InputId },
  Cleared: { id: InputId },
};

export const Change = UiSchema.TaggedEnum(changes);

export class ChangeDraft extends Command.Service<ChangeDraft>()("pico/composer-ui/ChangeDraft", {
  args: { session: SessionId, change: Change },
}) {}

const shown = Atom.make<ReadonlyMap<SessionId, Draft>>(new Map()).pipe(Atom.keepAlive);

const refusals = Atom.make<ReadonlyMap<SessionId, ReadonlyArray<string>>>(new Map()).pipe(
  Atom.keepAlive,
);

const noRefusals: ReadonlyArray<string> = [];

// The stop the user asked for in a session, under each id its draft has had, so that a tab with an older id
// finds it, also once the draft is gone: problem is null while pico/loop/interrupt has not answered.
export interface StopOf {
  readonly run: Seq;
  readonly problem: string | null;
}

export const stops = Atom.make<ReadonlyMap<SessionId, StopOf>>(new Map()).pipe(Atom.keepAlive);

export const SessionDraft = UiAtom.family(
  Atom.family((session: SessionId) => {
    const empty: Draft = { session, start: null, text: "", images: [], messages: [] };
    return Atom.make((get) => get(shown).get(session) ?? empty);
  }),
  { name: "SessionDraft" },
);

// A draft moved to another id keeps its refusals under the new one, which a tab that still has the old
// one reads through the draft it shows.
export const SessionRefusals = UiAtom.family(
  Atom.family((session: SessionId) =>
    Atom.make(
      (get) => get(refusals).get(get(shown).get(session)?.session ?? session) ?? noRefusals,
    ),
  ),
  { name: "SessionRefusals" },
);

export const SessionStop = UiAtom.family(
  Atom.family((session: SessionId) => Atom.make((get) => get(stops).get(session) ?? null)),
  { name: "SessionStop" },
);

export const idsOf = ({ session, earlier = [] }: Draft) => [session, ...earlier];

// The field shows what Drafts holds, through an Atom set in the task that reads or changes it: a key
// typed between the two would be written over with the text before it.
const inOneTask = Effect.provideService(Scheduler.PreventSchedulerYield, true);

export const drafts = ChangeDraft.toLayer(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const held = yield* Drafts;
    const upload = yield* makeUpload;
    const start = yield* makeStart;
    const send = yield* makeSend(upload, start);
    const scope = yield* Effect.scope;
    yield* Effect.forkScoped(startListed(start));

    // Each draft by the id a tab asks for it with, which is not its own id while a tab still has the id the
    // draft had before it moved.
    const show = (changed: ReadonlyArray<readonly [SessionId, Draft]>) =>
      registry.update(shown, (before) => {
        const next = new Map(before);
        for (const [key, draft] of changed)
          if (isEmpty(draft)) next.delete(key);
          else next.set(key, draft);
        return next;
      });
    const follow = (all: ReadonlyArray<Draft>) =>
      Effect.forEach(
        new Set([...registry.get(shown).keys(), ...all.map(({ session }) => session)]),
        (key) => Effect.map(held.of(key), (draft) => [key, draft] as const),
      ).pipe(Effect.map(show), inOneTask);
    // The first composer shows only once this is done, so nobody types into a field without its text.
    yield* held.all.pipe(Stream.take(1), Stream.runForEach(follow));
    yield* held.all.pipe(Stream.runForEach(follow), Effect.forkScoped);

    const take = <A>(session: SessionId, f: (draft: Draft) => readonly [A, Draft]) =>
      Effect.gen(function* () {
        const [taken, next] = f(yield* held.of(session));
        const draft = yield* held.update(session, () => next);
        show([
          [session, draft],
          [draft.session, draft],
        ]);
        return taken;
      }).pipe(inOneTask);
    const update = (session: SessionId, f: (draft: Draft) => Draft) =>
      take(session, (draft) => [undefined, f(draft)]);

    const refuse = (
      given: SessionId,
      f: (before: ReadonlyArray<string>) => ReadonlyArray<string>,
    ) =>
      Effect.flatMap(held.of(given), ({ session }) =>
        Effect.sync(() =>
          registry.update(refusals, (all) => new Map(all).set(session, f(all.get(session) ?? []))),
        ),
      );

    const add = (session: SessionId, image: DraftImage) =>
      upload(session, image).pipe(
        Effect.asVoid,
        Effect.catchTags({
          Offline: () => Effect.void,
          Failed: ({ message }) =>
            Effect.gen(function* () {
              const attached = yield* take(session, (draft) => [
                draft.images.some(({ id }) => id === image.id),
                withoutImage(draft, image.id),
              ]);
              if (attached)
                yield* refuse(session, (before) => [...before, notAttached(image.name, message)]);
            }),
        }),
      );

    // A retry sends the same id, so pico/loop/send records a message the daemon got before the
    // failure once.
    const deliver = (session: SessionId, message: DraftMessage) =>
      send(session, message).pipe(
        Effect.matchEffect({
          onSuccess: () => update(session, (draft) => withoutMessage(draft, message.id)),
          onFailure: (failed) =>
            Effect.gen(function* () {
              const kept = yield* take(session, (draft) => fail(draft, message.id, failed));
              if (kept) return;
              yield* refuse(session, (before) => [...before, failed.reason]);
              // A message that leaves while it is Sending is one pico has, and Drafts gives a reader only
              // the newest drafts, so each gets the time to see it Failed first.
              yield* Effect.sleep("1 second");
              yield* update(session, (draft) => withoutMessage(draft, message.id));
            }),
        }),
        Effect.forkDetach({ startImmediately: true }),
      );

    return ({ session, change }) =>
      Change.match(change, {
        Typed: ({ text }) => update(session, (draft) => ({ ...draft, text })),
        Attached: ({ files }) =>
          Effect.gen(function* () {
            yield* refuse(session, () => files.filter((file) => !isImage(file)).map(notAnImage));
            const images = yield* held.attach(session, files.filter(isImage)).pipe(
              Effect.tap(() => Effect.map(held.of(session), (draft) => show([[session, draft]]))),
              inOneTask,
            );
            // pico keeps the images of an id that never becomes a session for ever.
            const { start } = yield* held.of(session);
            for (const image of start === null ? images : [])
              yield* Effect.forkIn(add(session, image), scope, { startImmediately: true });
          }),
        Removed: ({ id }) => update(session, (draft) => withoutImage(draft, id)),
        Submitted: () =>
          Effect.gen(function* () {
            yield* refuse(session, () => []);
            const id = InputId.make(yield* newUlid);
            const message = yield* take(session, (draft) => submit(draft, id));
            const ids = idsOf(yield* held.of(session));
            registry.update(stops, (all) => {
              const next = new Map(all);
              for (const id of ids) if (next.get(id)?.problem != null) next.delete(id);
              return next;
            });
            if (message !== undefined) yield* deliver(session, message);
          }),
        Retried: ({ id }) =>
          Effect.gen(function* () {
            const message = yield* take(session, (draft) => retry(draft, id));
            if (message !== undefined) yield* deliver(session, message);
          }),
        Cleared: ({ id }) => update(session, (draft) => withoutMessage(draft, id)),
      });
  }),
).pipe(Layer.provideMerge(AtomRegistry.layer));
