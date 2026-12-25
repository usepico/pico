import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import * as UiSchema from "effect/ui/UiSchema";
import { InputId } from "@usepico/loop/api";
import { SessionId } from "@usepico/transcript/api";

export const DraftImageId = Schema.String.pipe(Schema.brand("DraftImageId"));
export type DraftImageId = typeof DraftImageId.Type;

export const DraftImage = Schema.Struct({ id: DraftImageId, name: Schema.String });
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
  state: DraftMessageState,
});
export type DraftMessage = typeof DraftMessage.Type;

export const Draft = Schema.Struct({
  session: SessionId,
  text: Schema.String,
  images: Schema.Array(DraftImage),
  // Sent from the field, in the order of sending, and not known to be in the session.
  messages: Schema.Array(DraftMessage),
});
export type Draft = typeof Draft.Type;

// The draft of each session, kept on this device across restarts.
export class Drafts extends Context.Service<
  Drafts,
  {
    // The drafts that hold something, now and after each change.
    readonly all: Stream.Stream<ReadonlyArray<Draft>>;
    // of and update answer from memory, at once; a session without a draft has an empty one.
    readonly of: (session: SessionId) => Effect.Effect<Draft>;
    readonly update: (session: SessionId, change: (draft: Draft) => Draft) => Effect.Effect<Draft>;
    // Adds the files to the draft's images. An image leaves the device once update drops it from the
    // draft and its messages.
    readonly attach: (
      session: SessionId,
      files: ReadonlyArray<File>,
    ) => Effect.Effect<ReadonlyArray<DraftImage>>;
    // null when the draft no longer holds the image or its bytes cannot be read.
    readonly image: (session: SessionId, id: DraftImageId) => Effect.Effect<Blob | null>;
  }
>()("pico/ui/Drafts") {}
