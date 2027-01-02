import * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";
import type { SessionId } from "@usepico/transcript/api";
import type { DraftId } from "./device-drafts.ts";
import {
  type Draft,
  type DraftImage,
  type DraftImageId,
  DraftMessageState,
} from "@usepico/ui/client";

export const emptyOf = (session: SessionId): Draft => ({
  session,
  start: null,
  text: "",
  images: [],
  messages: [],
});

export const imagesOf = ({ images, messages, edit }: Draft) => [
  ...images,
  ...messages.flatMap((message) => message.images),
  ...(edit?.before.images ?? []),
];

interface Stored {
  readonly id: DraftId;
  readonly draft: Draft;
  readonly stored: ReadonlyArray<DraftImageId>;
}

// A draft as the window that wrote it left it: its sends ended with it, and an image whose bytes it
// had not stored is lost.
const leftBehind = ({ id: row, draft, stored }: Stored) => {
  const here = (images: ReadonlyArray<DraftImage>) =>
    images.filter(({ id, sent }) => sent !== undefined || stored.includes(id));
  const left: Draft = {
    ...draft,
    images: here(draft.images),
    ...(draft.edit !== undefined && {
      edit: {
        ...draft.edit,
        before: { ...draft.edit.before, images: here(draft.edit.before.images) },
      },
    }),
    messages: draft.messages
      .map((message) => ({
        ...message,
        images: here(message.images),
        state: message.state._tag === "Sending" ? DraftMessageState.Interrupted() : message.state,
      }))
      .filter(({ text, images }) => text !== "" || images.length > 0),
  };
  return { id: row, draft: left, discarded: false };
};

// The drafts a window finds on the device.
export const found = (stored: ReadonlyArray<Stored>, isEmpty: (draft: Draft) => boolean) =>
  stored.map(leftBehind).filter(({ draft }) => !isEmpty(draft));

// The bytes of an attached file, read as soon as it is attached.
export const bytesOf = (file: File) =>
  Effect.promise(() => file.arrayBuffer()).pipe(
    Effect.map((buffer) => new Uint8Array(buffer)),
    Effect.tapCause((cause) => Effect.logWarning("an attached image could not be read", cause)),
    Effect.forkDetach({ startImmediately: true }),
  );

export interface Unread {
  readonly draft: DraftId;
  readonly file: File;
  readonly bytes: Fiber.Fiber<Uint8Array>;
}
