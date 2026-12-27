import * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";
import type { SessionId } from "@usepico/transcript/api";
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

export const imagesOf = ({ images, messages }: Draft) => [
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

// The drafts a window finds on the device: those a move superseded, which a page that went while the move
// was under way may have stored again beside the new one, leave in strays and are not held.
export const found = (
  stored: ReadonlyArray<{
    readonly draft: Draft;
    readonly stored: ReadonlyArray<DraftImageId>;
  }>,
  isEmpty: (draft: Draft) => boolean,
) => {
  const superseded = new Set(stored.flatMap(({ draft }) => draft.earlier ?? []));
  return {
    strays: stored.flatMap(({ draft }) => (superseded.has(draft.session) ? [draft.session] : [])),
    drafts: stored
      .filter(({ draft }) => !superseded.has(draft.session))
      .map(leftBehind)
      .filter((draft) => !isEmpty(draft)),
  };
};

// The bytes of an attached file, read as soon as it is attached.
export const bytesOf = (file: File) =>
  Effect.promise(() => file.arrayBuffer()).pipe(
    Effect.map((buffer) => new Uint8Array(buffer)),
    Effect.tapCause((cause) => Effect.logWarning("an attached image could not be read", cause)),
    Effect.forkDetach({ startImmediately: true }),
  );

export interface Unread {
  readonly session: SessionId;
  readonly file: File;
  readonly bytes: Fiber.Fiber<Uint8Array>;
}
