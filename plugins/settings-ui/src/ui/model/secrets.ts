import { without } from "./keyed.ts";

// A row of pico/settings/secrets, as far as the page reads it. isSet is null while the keychain could not say.
export interface SecretRow {
  readonly owner: string;
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly isSet: boolean | null;
  readonly error: string | null;
}

// What the person is doing to one secret, held in the page's memory only. A secret without an edit shows as
// it is. version counts the edits of the typed text, so that an answer can tell whether the text it was sent
// with is still the text in the field, without the page keeping a second copy of the value. sent names the save
// or remove in flight, so that only its own answer ends it.
interface SecretEdit {
  readonly typing: boolean;
  readonly text: string;
  readonly sent: { readonly id: number; readonly version: number } | null;
  readonly error: string | null;
  readonly version: number;
}

export type SecretEdits = Readonly<Record<string, SecretEdit>>;

export interface Sending {
  readonly edits: SecretEdits;
  readonly send: { readonly value: string | null; readonly id: number } | undefined;
}

export const secretSearchText = (row: SecretRow) =>
  `${row.owner} ${row.title} ${row.description} ${row.key}`;

const put = (edits: SecretEdits, key: string, edit: SecretEdit): SecretEdits => ({
  ...edits,
  [key]: edit,
});

export const opened = (edits: SecretEdits, key: string): SecretEdits =>
  edits[key]?.sent != null
    ? edits
    : put(edits, key, {
        typing: true,
        text: "",
        sent: null,
        error: null,
        version: 0,
      });

export const typed = (edits: SecretEdits, key: string, text: string): SecretEdits => {
  const edit = edits[key];
  return edit === undefined || !edit.typing
    ? edits
    : put(edits, key, {
        ...edit,
        text,
        error: null,
        version: edit.version + 1,
      });
};

export const cancelled = (edits: SecretEdits, key: string): SecretEdits => without(edits, key);

// Save needs a typed value and no save in flight for the key. id names the save.
export const saving = (edits: SecretEdits, key: string, id: number): Sending => {
  const edit = edits[key];
  if (edit === undefined || !edit.typing || edit.sent != null || edit.text === "")
    return { edits, send: undefined };
  return {
    edits: put(edits, key, {
      ...edit,
      sent: { id, version: edit.version },
      error: null,
    }),
    send: { value: edit.text, id },
  };
};

export const removing = (edits: SecretEdits, key: string, id: number): Sending => {
  const edit = edits[key];
  if (edit?.sent != null || edit?.typing === true) return { edits, send: undefined };
  return {
    edits: put(edits, key, {
      typing: false,
      text: "",
      sent: { id, version: 0 },
      error: null,
      version: 0,
    }),
    send: { value: null, id },
  };
};

// Whether the save or remove with this id is the one in flight for the key. A cancelled edit, or one opened
// again since, has another or none.
export const isInFlight = (edits: SecretEdits, key: string, id: number) =>
  edits[key]?.sent?.id === id;

// The save or remove sent with this id took. The field is cleared only when it still holds what was sent:
// text typed since stays. An answer to a save that is no longer the one in flight changes nothing here.
export const answered = (edits: SecretEdits, key: string, id: number): SecretEdits => {
  const edit = edits[key];
  if (edit?.sent?.id !== id) return edits;
  return edit.version === edit.sent.version
    ? without(edits, key)
    : put(edits, key, { ...edit, sent: null });
};

// The save or remove sent with this id failed. The one in flight keeps its typed text and shows the reason.
// One that was cancelled shows the reason on a row of its own, so that the person is not left thinking it
// was saved. One whose edit was opened again since shows nothing: the list read after it tells the state.
export const failed = (edits: SecretEdits, key: string, id: number, text: string): SecretEdits => {
  const edit = edits[key];
  if (edit === undefined)
    return put(edits, key, {
      typing: false,
      text: "",
      sent: null,
      error: `A change that was cancelled failed: ${text}`,
      version: 0,
    });
  return edit.sent?.id === id ? put(edits, key, { ...edit, sent: null, error: text }) : edits;
};
