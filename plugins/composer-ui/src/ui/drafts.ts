import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Scheduler from "effect/Scheduler";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Command from "effect/ui/Command";
import * as UiAtom from "effect/ui/UiAtom";
import * as UiSchema from "effect/ui/UiSchema";
import { InputId } from "@usepico/loop/api";
import { Seq, SessionId } from "@usepico/transcript/api";
import {
  type Draft,
  type DraftImage,
  DraftImageId,
  type DraftMessage,
  Drafts,
  changeEdit,
  closeEdit,
  editAt,
  isEmpty,
  Lines,
  View,
} from "@usepico/ui/client";
import { newUlid } from "@usepico/ulid";
import { ShownLine } from "./slot/line.ts";
import { isImage, notAnImage, notAttached } from "./attaching.ts";
import {
  fail,
  retry,
  submit,
  submitEdit,
  withoutEditImage,
  withoutImage,
  withoutMessage,
} from "./draft.ts";
import { makeSend } from "./sending.ts";
import { makeStart, startListed } from "./starting.ts";
import { makeUpload } from "./uploads.ts";

const Files = Schema.Array(Schema.instanceOf(File));

const changes = {
  Typed: { text: Schema.String },
  Attached: { files: Files },
  Removed: { id: DraftImageId },
  Submitted: {},
  // The edit is closed, or left as the user wrote it.
  Dropped: {},
  Left: {},
  // The kept draft in the folded bar is pressed: back to the bottom field, which takes the focus.
  Resumed: {},
  Retried: { id: InputId },
  Cleared: { id: InputId },
  // The user discards an unsent message.
  Dismissed: { id: InputId },
};

export const Change = UiSchema.TaggedEnum(changes);

export const ComposerMessage = UiSchema.TaggedEnum({
  ...changes,
  // A change of the text that an editor made while it showed `session`, with its number.
  Typed: { session: SessionId, text: Schema.String, n: Schema.Finite },
  Written: { n: Schema.Finite },
  // The click on Discard. Cleared is also sent when the session turns out to hold the message, and that one must not move the focus.
  Discarded: { id: InputId },
  Ignored: {},
  Answered: { outcome: Schema.Literals(["chosen", "withdrawn"]) },
  ModelReported: { problem: Schema.NullOr(Schema.String) },
  PanelTook: { type: Schema.String },
  PanelGave: { type: Schema.String },
  PanelFailed: { type: Schema.String },
  RunChanged: {
    watched: SessionId,
    run: Schema.NullOr(Schema.Struct({ session: SessionId, run: Seq })),
  },
  LinkChanged: { away: Schema.Boolean },
  LineChanged: { line: ShownLine },
  Escaped: {},
  Pressed: {},
});

const heirOf = (seq: Seq | undefined) =>
  seq === undefined ? undefined : ({ _tag: "Edit", seq } as const);

export class ChangeDraft extends Command.Service<ChangeDraft>()("pico/composer-ui/ChangeDraft", {
  // edit names the place of the edit the change is for, and none means the field at the bottom.
  args: {
    session: SessionId,
    change: Change,
    edit: Schema.optionalKey(Schema.Struct({ place: Schema.NullOr(Seq) })),
  },
}) {}

const shown = Atom.make<ReadonlyMap<SessionId, Draft>>(new Map()).pipe(Atom.keepAlive);

const emptyDraft = (session: SessionId): Draft => ({
  session,
  start: null,
  text: "",
  images: [],
  messages: [],
});

// Reads Drafts for an id `shown` has no entry for: a draft moved to a new id is asked for by its tab
// before Drafts.all tells of the move.
const lookup = Atom.make({ of: emptyDraft }).pipe(Atom.keepAlive);

const refusals = Atom.make<ReadonlyMap<SessionId, ReadonlyArray<string>>>(new Map()).pipe(
  Atom.keepAlive,
);

const noRefusals: ReadonlyArray<string> = [];

// The stop the user asked for in each run, which every composer showing the run reads: null while
// pico/loop/interrupt has not failed, and the reason it did once it has. A run has no record until stopped.
export const stops = Atom.make<ReadonlyMap<Seq, string | null>>(new Map()).pipe(Atom.keepAlive);

export const SessionDraft = UiAtom.family(
  Atom.family((session: SessionId) =>
    Atom.make((get) => get(shown).get(session) ?? get(lookup).of(session)),
  ),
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

export const RunStop = UiAtom.family(
  Atom.family((run: Seq | null) =>
    Atom.make((get) => (run === null ? undefined : get(stops).get(run))),
  ),
  { name: "RunStop" },
);

// The field shows what Drafts holds, through an Atom set in the task that reads or changes it: a key
// typed between the two would be written over with the text before it.
const inOneTask = Effect.provideService(Scheduler.PreventSchedulerYield, true);

export const drafts = ChangeDraft.toLayer(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const held = yield* Drafts;
    const lines = yield* Lines;
    const run = Effect.runSyncWith(yield* Effect.context<never>());
    registry.set(lookup, { of: (session) => run(held.of(session)) });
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

    const add = (session: SessionId, image: DraftImage, edit?: { readonly place: Seq | null }) =>
      upload(session, image).pipe(
        Effect.asVoid,
        Effect.catchTags({
          Offline: () => Effect.void,
          Failed: ({ message }) =>
            Effect.gen(function* () {
              const attached = yield* take(session, (draft) =>
                edit === undefined
                  ? [draft.images.some(({ id }) => id === image.id), withoutImage(draft, image.id)]
                  : [
                      editAt(draft, edit.place)?.images.some(({ id }) => id === image.id) === true,
                      withoutEditImage(draft, edit.place, image.id),
                    ],
              );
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
          // A message that continues a version stays until the window holds its input, which the field
          // of the session watches for: the line it belongs to shows it until then.
          onSuccess: () =>
            message.continues === undefined
              ? update(session, (draft) => withoutMessage(draft, message.id))
              : Effect.void,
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

    return ({ session, change, edit }) =>
      Change.match(change, {
        Typed: ({ text }) =>
          update(session, (draft) =>
            edit === undefined
              ? { ...draft, text }
              : changeEdit(draft, edit.place, (held) => ({ ...held, text })),
          ),
        Attached: ({ files }) =>
          Effect.gen(function* () {
            yield* refuse(session, () => files.filter((file) => !isImage(file)).map(notAnImage));
            const images = yield* held.attach(session, files.filter(isImage), edit).pipe(
              Effect.tap(() => Effect.map(held.of(session), (draft) => show([[session, draft]]))),
              inOneTask,
            );
            // pico keeps the images of an id that never becomes a session for ever.
            const { start } = yield* held.of(session);
            for (const image of start === null ? images : [])
              yield* Effect.forkIn(add(session, image, edit), scope, {
                startImmediately: true,
              });
          }),
        Removed: ({ id }) =>
          update(session, (draft) =>
            edit === undefined ? withoutImage(draft, id) : withoutEditImage(draft, edit.place, id),
          ),
        Submitted: () =>
          Effect.gen(function* () {
            yield* refuse(session, () => []);
            const id = InputId.make(yield* newUlid);
            const blocked = (yield* held.of(session)).messages.some(
              ({ continues, state }) => continues !== undefined && state._tag === "Sending",
            );
            if (blocked) return;
            const from =
              edit === undefined ? undefined : editAt(yield* held.of(session), edit.place)?.from;
            const after = from === undefined ? undefined : yield* lines.before(session, from);
            if (edit !== undefined && from === undefined) return;
            if (from !== undefined && after === undefined) {
              yield* refuse(session, () => [
                "the message to edit has no entry before it in this session",
              ]);
              return;
            }
            const line = Option.getOrUndefined(yield* lines.now(session).pipe(Effect.option));
            if (edit === undefined && line?.slot?.holds._tag === "Unsent") return;
            const message = yield* take(session, (draft) =>
              edit !== undefined && after !== undefined
                ? submitEdit(draft, id, edit.place, after)
                : submit(draft, id, line?.after == null ? undefined : { after: line.after }),
            );
            if (message === undefined) return;
            if (message.continues?.at !== undefined)
              yield* lines.turn(session, View.Edit({ from: message.continues.at.from }));
            if (message.continues !== undefined) yield* lines.sent(session, id);
            yield* deliver(session, message);
          }),
        // The composer of the edit unmounts once the draft no longer holds it, which would end this task before
        // the window turned, so the turn is not interruptible.
        Dropped: () =>
          Effect.gen(function* () {
            if (edit === undefined) return;
            const line = Option.getOrUndefined(yield* lines.now(session).pipe(Effect.option));
            yield* update(session, (draft) => closeEdit(draft, edit.place));
            if (line !== undefined) yield* lines.turn(session, line.back, heirOf(line.slot?.from));
          }).pipe(Effect.uninterruptible),
        Left: () =>
          Effect.gen(function* () {
            if (edit === undefined) return;
            const line = Option.getOrUndefined(yield* lines.now(session).pipe(Effect.option));
            if (line !== undefined) yield* lines.turn(session, line.back, heirOf(line.slot?.from));
          }),
        Resumed: () =>
          Effect.gen(function* () {
            const line = Option.getOrUndefined(yield* lines.now(session).pipe(Effect.option));
            if (line !== undefined) yield* lines.turn(session, line.back);
          }),
        Retried: ({ id }) =>
          Effect.gen(function* () {
            const message = yield* take(session, (draft) => retry(draft, id));
            if (message === undefined) return;
            // The window may have turned since the send: the conversation shows once the input is held.
            if (message.continues !== undefined) yield* lines.sent(session, id);
            yield* deliver(session, message);
          }),
        Cleared: ({ id }) => update(session, (draft) => withoutMessage(draft, id)),
        Dismissed: ({ id }) =>
          Effect.gen(function* () {
            const draft = yield* held.of(session);
            const gone = draft.messages.find((message) => message.id === id);
            yield* update(session, (now) => withoutMessage(now, id));
            // Discarding an unsent version leaves the version it started from on screen. Its composer
            // unmounts with the message, so the turn is not interruptible.
            if (gone?.continues?.at !== undefined)
              yield* lines.turn(
                session,
                View.Version({ input: gone.continues.at.from }),
                heirOf(gone.continues.at.from),
              );
          }).pipe(Effect.uninterruptible),
      });
  }),
).pipe(Layer.provideMerge(AtomRegistry.layer));
