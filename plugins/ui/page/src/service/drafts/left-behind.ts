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
export const leftBehind = ({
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
