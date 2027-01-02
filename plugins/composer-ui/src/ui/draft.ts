import type { InputId } from "@usepico/loop/api";
import type { Seq } from "@usepico/transcript/api";
import {
  closeEdit,
  type DaemonFailed,
  type Draft,
  type DraftEdit,
  type DraftImageId,
  type DraftMessage,
  DraftMessageState,
  editAt,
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

// A session starts with a model, so its first message waits until the user has chosen one.
export const needsModel = ({ start }: Draft) => start?.model === null;

// A message waits until the draft has a workspace, which the page where the composer is shown asks for.
const needsWorkspace = ({ start }: Draft) => start?.workspace === null;

// Whether a send of the draft now is for the page to answer with a choice of workspace.
export const asksForWorkspace = (draft: Draft) =>
  needsWorkspace(draft) &&
  !needsModel(draft) &&
  (draft.text.trim() !== "" || draft.images.length > 0);

export const withoutImage = (draft: Draft, id: DraftImageId): Draft => ({
  ...draft,
  images: draft.images.filter((image) => image.id !== id),
});

export const withoutEditImage = (draft: Draft, place: Seq | null, id: DraftImageId): Draft => ({
  ...draft,
  edits: (draft.edits ?? []).map((edit) =>
    edit.place === place
      ? { ...edit, images: edit.images.filter((image) => image.id !== id) }
      : edit,
  ),
});

export const withoutMessage = (draft: Draft, id: InputId): Draft => ({
  ...draft,
  messages: draft.messages.filter((message) => message.id !== id),
});

const sending = (draft: Draft, held: Omit<DraftMessage, "state">) => {
  const message = { ...held, state: DraftMessageState.Sending() };
  return [message, { ...draft, messages: [...draft.messages, message] }] as const;
};

// Each answers the message to send now, if there is one, beside the draft that holds it. continues is
// where the send goes on, fixed by the caller from the line on screen.
export const submit = (
  draft: Draft,
  id: InputId,
  continues?: DraftMessage["continues"],
): readonly [DraftMessage | undefined, Draft] => {
  const text = draft.text.trim() === "" ? "" : draft.text;
  if (needsModel(draft) || needsWorkspace(draft) || (text === "" && draft.images.length === 0))
    return [undefined, draft];
  return sending(
    { ...draft, text: "", images: [] },
    {
      id,
      text,
      images: draft.images,
      ...(continues !== undefined && { continues }),
    },
  );
};

// The message of the edit at a place, which leaves the draft as an unsent version in its place. The field
// at the bottom is not touched.
export const submitEdit = (
  draft: Draft,
  id: InputId,
  place: Seq | null,
  after: Seq,
): readonly [DraftMessage | undefined, Draft] => {
  const edit: DraftEdit | undefined = editAt(draft, place);
  if (edit === undefined) return [undefined, draft];
  const text = edit.text.trim() === "" ? "" : edit.text;
  if (text === "" && edit.images.length === 0) return [undefined, draft];
  return sending(closeEdit(draft, place), {
    id,
    text,
    images: edit.images,
    continues: { after, at: { place, from: edit.from } },
  });
};

// Whether a message that takes the conversation back is on its way.
export const isTurning = ({ messages }: Pick<Draft, "messages">) =>
  messages.some(({ continues, state }) => continues !== undefined && state._tag === "Sending");

// Whether another message that takes the conversation back is on its way: this one's take-back would
// take that message's new version back.
export const turnsElsewhere = ({ messages }: Pick<Draft, "messages">, message: DraftMessage) =>
  message.continues !== undefined &&
  messages.some(
    ({ id, continues, state }) =>
      id !== message.id && continues !== undefined && state._tag === "Sending",
  );

export const retry = (draft: Draft, id: InputId): readonly [DraftMessage | undefined, Draft] => {
  const message = draft.messages.find((each) => each.id === id);
  return message === undefined || message.state._tag === "Sending" || turnsElsewhere(draft, message)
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
