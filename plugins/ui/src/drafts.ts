import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import * as UiSchema from "effect/ui/UiSchema";
import { ImageRef } from "@usepico/images/api";
import { InputId } from "@usepico/loop/api";
import { ModelRef } from "@usepico/models/api";
import { titleOf } from "@usepico/titles/api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { WorkspaceId } from "@usepico/workspaces/api";

export const DraftImageId = Schema.String.pipe(Schema.brand("DraftImageId"));
export type DraftImageId = typeof DraftImageId.Type;

// An image with sent is one the session already holds: the device keeps no bytes for it, and a send uses
// sent as its reference.
export const DraftImage = Schema.Struct({
  id: DraftImageId,
  name: Schema.String,
  sent: Schema.optionalKey(ImageRef),
});
export type DraftImage = typeof DraftImage.Type;

// Interrupted is what Sending becomes once the window that sent the message is gone: pico may or may
// not have recorded it.
export const DraftMessageState = UiSchema.TaggedEnum({
  Sending: {},
  Interrupted: {},
  Failed: { reason: Schema.String },
});
export type DraftMessageState = typeof DraftMessageState.Type;

export const DraftMessage = Schema.Struct({
  id: InputId,
  text: Schema.String,
  images: Schema.Array(DraftImage),
  // The seq of the input this message takes the place of, which the send takes back first.
  replaces: Schema.optionalKey(Seq),
  state: DraftMessageState,
});
export type DraftMessage = typeof DraftMessage.Type;

// "none" is the user's choice of a session in no workspace. It is no id, so a draft's workspace of null
// stays "not chosen yet".
export const noWorkspace = "none";
export const DraftWorkspace = Schema.Union([WorkspaceId, Schema.Literal(noWorkspace)]);
export type DraftWorkspace = typeof DraftWorkspace.Type;

// What pico makes the session with at the first send. model is null until the user picks one, and
// workspace until the user picks a workspace or "none", or makes a workspace.
export const DraftStart = Schema.Struct({
  workspace: Schema.NullOr(DraftWorkspace),
  model: Schema.NullOr(ModelRef),
});
export type DraftStart = typeof DraftStart.Type;

// The earlier message the field holds for editing, and what the field held before that.
export const DraftEdit = Schema.Struct({
  input: Seq,
  before: Schema.Struct({ text: Schema.String, images: Schema.Array(DraftImage) }),
});
export type DraftEdit = typeof DraftEdit.Type;

export const Draft = Schema.Struct({
  session: SessionId,
  // null once pico has the session.
  start: Schema.NullOr(DraftStart),
  text: Schema.String,
  images: Schema.Array(DraftImage),
  // Sent from the field, in the order of sending, and not known to be in the session.
  messages: Schema.Array(DraftMessage),
  edit: Schema.optionalKey(DraftEdit),
  // Every id the draft had before Drafts.move gave it this one, the oldest first.
  earlier: Schema.optionalKey(Schema.Array(SessionId)),
});
export type Draft = typeof Draft.Type;

// The id a session's draft has now, which is the session itself for one that never moved.
export const headOf = (drafts: ReadonlyArray<Draft>, session: SessionId): SessionId =>
  drafts.find((draft) => draft.earlier?.includes(session) === true)?.session ?? session;

export interface Move {
  readonly from: SessionId;
  readonly to: SessionId;
}

// Whether the draft holds nothing at all, which a device does not store.
export const isEmpty = ({ start, text, images, messages, edit }: Draft) =>
  start === null &&
  text === "" &&
  images.length === 0 &&
  messages.length === 0 &&
  edit === undefined;

// Whether the user has put nothing in it yet; spaces alone are nothing.
export const isBlank = ({ text, images, messages, edit }: Draft) =>
  text.trim() === "" && images.length === 0 && messages.length === 0 && edit === undefined;

export interface EditedMessage {
  readonly input: Seq;
  readonly text: string;
  readonly images: ReadonlyArray<DraftImage>;
}

// Puts an earlier message in the field and keeps what the field held until the edit ends. Editing the
// message already in edit changes nothing, and another message replaces the field without touching what
// was kept.
export const startEdit = (draft: Draft, { input, text, images }: EditedMessage): Draft =>
  draft.edit?.input === input
    ? draft
    : {
        ...draft,
        text,
        images,
        edit: { input, before: draft.edit?.before ?? { text: draft.text, images: draft.images } },
      };

// Puts back what the field held before the edit.
export const cancelEdit = (draft: Draft): Draft => {
  if (draft.edit === undefined) return draft;
  const { edit, ...rest } = draft;
  return { ...rest, text: edit.before.text, images: edit.before.images };
};

export const isSending = ({ messages }: Pick<Draft, "messages">) =>
  messages.some(({ state }) => state._tag === "Sending");

export interface DraftTitle {
  readonly title: string | null;
  // The message the title is of, while it is on its way.
  readonly sending: InputId | null;
}

// The title pico will give the session of the draft, by its first message or else by its field. last is the
// title of the draft before a change: once the message it is of has left the draft while on its way, it
// stays, since pico has the message but its title for the session may still be on its way here.
export const draftTitle = (
  { text, images, messages }: Pick<Draft, "text" | "images" | "messages">,
  last: DraftTitle = { title: null, sending: null },
): DraftTitle => {
  if (last.sending !== null && !messages.some(({ id }) => id === last.sending)) return last;
  for (const message of messages) {
    const title = titleOf(message);
    if (title !== null)
      return { title, sending: message.state._tag === "Sending" ? message.id : null };
  }
  return { title: titleOf({ text, images }), sending: null };
};

// The draft of each session, kept on this device across restarts.
export class Drafts extends Context.Service<
  Drafts,
  {
    // The drafts that hold something or have a start, now and after each change.
    readonly all: Stream.Stream<ReadonlyArray<Draft>>;
    // of and update answer from memory, at once; a session without a draft has an empty one.
    readonly of: (session: SessionId) => Effect.Effect<Draft>;
    readonly update: (session: SessionId, change: (draft: Draft) => Draft) => Effect.Effect<Draft>;
    // Adds the files to the draft's images, none once it was discarded. An image leaves the device once
    // update drops it from the draft and its messages.
    readonly attach: (
      session: SessionId,
      files: ReadonlyArray<File>,
    ) => Effect.Effect<ReadonlyArray<DraftImage>>;
    // null when the draft does not hold the image or its bytes cannot be read.
    readonly image: (session: SessionId, id: DraftImageId) => Effect.Effect<Blob | null>;
    // Gives a session pico does not have, by a ULID you choose, a draft with a start, whose model is the
    // one last chosen on this device.
    readonly begin: (
      session: SessionId,
      workspace: DraftStart["workspace"],
    ) => Effect.Effect<Draft>;
    // Gives the draft of from the id to, one write on the device that also moves its images, for when
    // pico/loop/create or pico/workspaces/open refuses from as a deleted session's. Answers the id the
    // draft has after it: to, or the id an earlier move gave, so that every message of the draft moves
    // once; answers from, moving nothing, when the device cannot store the move. Every other operation
    // of Drafts takes any id the draft had for its draft, for as long as the draft exists.
    readonly move: (from: SessionId, to: SessionId) => Effect.Effect<SessionId>;
    // Every move while the window runs, in the order they were made, each once. A reader that is busy
    // loses none. When the window starts, it tells each old id of a draft once, with the id the draft has
    // now.
    readonly moves: Stream.Stream<Move>;
    // Tells which model the user chose, in a draft or in a session.
    readonly chose: (model: ModelRef) => Effect.Effect<void>;
    // Takes away a draft with a start, unless a message of it is on its way, and answers whether restore
    // can bring it back as it was, also its images, until the window reloads. A blank one goes for good.
    readonly discard: (session: SessionId) => Effect.Effect<boolean>;
    readonly restore: (session: SessionId) => Effect.Effect<void>;
    // The drafts restore can bring back, the newest discard last, now and after each change.
    readonly discarded: Stream.Stream<ReadonlyArray<Draft>>;
  }
>()("pico/ui/Drafts") {}

type DraftsShape = Context.Service.Shape<typeof Drafts>;

// Gives each operation that takes a session the id its draft has now, so that no operation answers for
// an id the draft left. An implementation passes its own operations, which then only meet current ids.
export const atHead = (
  resolve: (session: SessionId) => SessionId,
  drafts: DraftsShape,
): DraftsShape => ({
  ...drafts,
  of: (session) => Effect.suspend(() => drafts.of(resolve(session))),
  update: (session, change) => Effect.suspend(() => drafts.update(resolve(session), change)),
  attach: (session, files) => Effect.suspend(() => drafts.attach(resolve(session), files)),
  image: (session, image) => Effect.suspend(() => drafts.image(resolve(session), image)),
  begin: (session, workspace) => Effect.suspend(() => drafts.begin(resolve(session), workspace)),
  discard: (session) => Effect.suspend(() => drafts.discard(resolve(session))),
  restore: (session) => Effect.suspend(() => drafts.restore(resolve(session))),
});
