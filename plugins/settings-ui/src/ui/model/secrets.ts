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
// with is still the text in the field, without the page keeping a second copy of the value.
export interface SecretEdit {
  readonly typing: boolean;
  readonly text: string;
  readonly busy: boolean;
  readonly error: string | null;
  readonly version: number;
}

export type SecretEdits = Readonly<Record<string, SecretEdit>>;

export interface Sending {
  readonly edits: SecretEdits;
  readonly send: { readonly value: string | null; readonly version: number } | undefined;
}

export const secretSearchText = (row: SecretRow) =>
  `${row.owner} ${row.title} ${row.description} ${row.key}`;

const put = (edits: SecretEdits, key: string, edit: SecretEdit): SecretEdits => ({
  ...edits,
  [key]: edit,
});

export const opened = (edits: SecretEdits, key: string): SecretEdits =>
  edits[key]?.busy === true
    ? edits
    : put(edits, key, { typing: true, text: "", busy: false, error: null, version: 0 });

export const typed = (edits: SecretEdits, key: string, text: string): SecretEdits => {
  const edit = edits[key];
  return edit === undefined || !edit.typing
    ? edits
    : put(edits, key, { ...edit, text, error: null, version: edit.version + 1 });
};

export const cancelled = (edits: SecretEdits, key: string): SecretEdits => without(edits, key);

// Save needs a typed value and no save in flight for the key.
export const saving = (edits: SecretEdits, key: string): Sending => {
  const edit = edits[key];
  if (edit === undefined || !edit.typing || edit.busy || edit.text === "")
    return { edits, send: undefined };
  return {
    edits: put(edits, key, { ...edit, busy: true, error: null }),
    send: { value: edit.text, version: edit.version },
  };
};

export const removing = (edits: SecretEdits, key: string): Sending => {
  const edit = edits[key];
  if (edit?.busy === true || edit?.typing === true) return { edits, send: undefined };
  const version = (edit?.version ?? 0) + 1;
  return {
    edits: put(edits, key, { typing: false, text: "", busy: true, error: null, version }),
    send: { value: null, version },
  };
};

// The save or remove sent with this version took. The field is cleared only when it still holds what was
// sent: text typed since stays, and so does a field that was cancelled and opened again.
export const answered = (edits: SecretEdits, key: string, version: number): SecretEdits => {
  const edit = edits[key];
  if (edit === undefined) return edits;
  return edit.version === version ? without(edits, key) : put(edits, key, { ...edit, busy: false });
};

// The save or remove failed. A cancelled edit has no row state left to show the reason on.
export const failed = (edits: SecretEdits, key: string, text: string): SecretEdits => {
  const edit = edits[key];
  return edit === undefined ? edits : put(edits, key, { ...edit, busy: false, error: text });
};
