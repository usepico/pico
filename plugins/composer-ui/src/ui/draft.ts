import type { InputId } from "@usepico/loop/api";
import {
  type DaemonFailed,
  type Draft,
  type DraftImageId,
  type DraftMessage,
  DraftMessageState,
} from "@usepico/ui/client";

export interface FailedSend {
  readonly reason: string;
  readonly refused: ReadonlyArray<DraftImageId>;
}

export const failedText = (failed: DaemonFailed) =>
  failed._tag === "Failed" ? failed.message : failed.reason;

export const failedSend = (failed: DaemonFailed): FailedSend => ({
  reason: failedText(failed),
  refused: [],
});

export const isEmpty = ({ start, text, images, messages }: Draft) =>
  start === null && text === "" && images.length === 0 && messages.length === 0;

// A session starts with a model, so its first message waits until the user has chosen one.
export const needsModel = ({ start }: Draft) => start?.model === null;

// A message waits until the draft has a workspace, which the page where the composer is shown asks for.
export const needsWorkspace = ({ start }: Draft) => start?.workspace === null;

// Whether a send of the draft now is for the page to answer with a choice of workspace.
export const asksForWorkspace = (draft: Draft) =>
  needsWorkspace(draft) &&
  !needsModel(draft) &&
  (draft.text.trim() !== "" || draft.images.length > 0);

export const withoutImage = (draft: Draft, id: DraftImageId): Draft => ({
  ...draft,
  images: draft.images.filter((image) => image.id !== id),
});

export const withoutMessage = (draft: Draft, id: InputId): Draft => ({
  ...draft,
  messages: draft.messages.filter((message) => message.id !== id),
});

const sending = (draft: Draft, { id, text, images }: Omit<DraftMessage, "state">) => {
  const message = { id, text, images, state: DraftMessageState.Sending() };
  return [message, { ...draft, messages: [...draft.messages, message] }] as const;
};

// Each answers the message to send now, if there is one, beside the draft that holds it.
export const submit = (draft: Draft, id: InputId): readonly [DraftMessage | undefined, Draft] => {
  const text = draft.text.trim() === "" ? "" : draft.text;
  return needsModel(draft) || needsWorkspace(draft) || (text === "" && draft.images.length === 0)
    ? [undefined, draft]
    : sending({ ...draft, text: "", images: [] }, { id, text, images: draft.images });
};

export const retry = (draft: Draft, id: InputId): readonly [DraftMessage | undefined, Draft] => {
  const message = draft.messages.find((each) => each.id === id);
  return message === undefined || message.state._tag === "Sending"
    ? [undefined, draft]
    : sending(withoutMessage(draft, id), message);
};

export const hasContent = ({ text, images }: Pick<DraftMessage, "text" | "images">) =>
  text !== "" || images.length > 0;

// Answers whether the message has something left to send again.
export const fail = (
  draft: Draft,
  id: InputId,
  { reason, refused }: FailedSend,
): readonly [boolean, Draft] => {
  const messages = draft.messages.map((message) =>
    message.id === id
      ? {
          ...message,
          images: message.images.filter((image) => !refused.includes(image.id)),
          state: DraftMessageState.Failed({ reason }),
        }
      : message,
  );
  return [
    messages.some((message) => message.id === id && hasContent(message)),
    { ...draft, messages },
  ];
};
