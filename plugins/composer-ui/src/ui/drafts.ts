import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Command from "effect/ui/Command";
import * as UiAtom from "effect/ui/UiAtom";
import * as UiSchema from "effect/ui/UiSchema";
import { InputId } from "@usepico/loop/api";
import { SessionId } from "@usepico/transcript/api";
import { newUlid } from "@usepico/ulid";
import { isImage, notAnImage, notAttached } from "./attaching.ts";
import {
  attach,
  type Draft,
  empty,
  isEmpty,
  keepUnsent,
  type Message,
  refuseImage,
  takeContent,
  takeImage,
  takeUnsent,
} from "./draft.ts";
import { type Attachment, HeldImages } from "./held-images.ts";
import { makeSend } from "./sending.ts";

const Files = Schema.Array(Schema.instanceOf(File));

export const changes = {
  Typed: { text: Schema.String },
  Attached: { files: Files },
  Removed: { url: Schema.String },
  Submitted: {},
  Retried: { id: InputId },
  Cleared: { id: InputId },
};

const Change = UiSchema.TaggedEnum(changes);

export class ChangeDraft extends Command.Service<ChangeDraft>()("pico/composer-ui/ChangeDraft", {
  args: { session: SessionId, change: Change },
}) {}

const all = Atom.make<ReadonlyMap<SessionId, Draft>>(new Map()).pipe(Atom.keepAlive);

export const SessionDraft = UiAtom.family(
  Atom.family((session: SessionId) => Atom.make((get) => get(all).get(session) ?? empty)),
  { name: "SessionDraft" },
);

// The drafts live as long as this layer, which the window builds once for all its tabs, so a composer
// that goes away leaves its session's draft, and the composers of one session share it.
export const drafts = ChangeDraft.toLayer(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const held = yield* HeldImages;
    const send = yield* makeSend;
    const scope = yield* Effect.scope;

    const take = <A>(session: SessionId, f: (draft: Draft) => readonly [A, Draft]) =>
      Effect.sync(() =>
        registry.modify(all, (before) => {
          const [taken, draft] = f(before.get(session) ?? empty);
          const next = new Map(before);
          if (isEmpty(draft)) next.delete(session);
          else next.set(session, draft);
          return [taken, next];
        }),
      );
    const update = (session: SessionId, f: (draft: Draft) => Draft) =>
      take(session, (draft) => [undefined, f(draft)]);

    const release = (images: ReadonlyArray<Attachment>) =>
      held.release(images.map(({ url }) => url));

    const add = (session: SessionId, { name, url }: Attachment) =>
      held.reference(session, url).pipe(
        Effect.asVoid,
        Effect.catchTags({
          Offline: () => Effect.void,
          Failed: ({ message }) =>
            Effect.flatMap(
              take(session, (draft) => refuseImage(draft, url, notAttached(name, message))),
              release,
            ),
        }),
      );

    // A retry sends the same id, so pico/loop/send records a message the daemon got before the
    // failure once.
    const deliver = (session: SessionId, message: Message) =>
      send(session, message).pipe(
        Effect.matchEffect({
          onSuccess: () => release(message.images),
          onFailure: (failed) =>
            Effect.andThen(
              update(session, (draft) => keepUnsent(draft, message, failed)),
              held.release(failed.refusedUrls),
            ),
        }),
      );

    return ({ session, change }) =>
      Change.match(change, {
        Typed: ({ text }) => update(session, (draft) => ({ ...draft, text })),
        Attached: ({ files }) =>
          Effect.gen(function* () {
            const images = yield* held.hold(files.filter(isImage));
            const refusals = files.filter((file) => !isImage(file)).map(notAnImage);
            yield* update(session, (draft) => attach(draft, images, refusals));
            for (const image of images)
              yield* Effect.forkIn(add(session, image), scope, { startImmediately: true });
          }),
        Removed: ({ url }) =>
          Effect.flatMap(
            take(session, (draft) => takeImage(draft, url)),
            release,
          ),
        Submitted: () =>
          Effect.gen(function* () {
            const content = yield* take(session, takeContent);
            if (content === undefined) return;
            yield* deliver(session, { id: InputId.make(yield* newUlid), ...content });
          }).pipe(Effect.forkDetach({ startImmediately: true }), Effect.asVoid),
        Retried: ({ id }) =>
          Effect.gen(function* () {
            const unsent = yield* take(session, (draft) => takeUnsent(draft, id));
            if (unsent !== undefined) yield* deliver(session, unsent);
          }).pipe(Effect.forkDetach({ startImmediately: true }), Effect.asVoid),
        Cleared: ({ id }) =>
          Effect.flatMap(
            take(session, (draft) => takeUnsent(draft, id)),
            (unsent) => release(unsent?.images ?? []),
          ),
      });
  }),
).pipe(Layer.provideMerge(AtomRegistry.layer), Layer.provide(HeldImages.layer));
