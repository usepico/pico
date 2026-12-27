import * as Schema from "effect/Schema";
import { Draft } from "./draft.ts";

// What a window keeps in its sessionStorage, which a reload and a closed tab leave and a closed window
// takes: the changes not saved yet on both pages, and whether a restart of pico was asked for.
export const Stored = Schema.Struct({
  drafts: Schema.Record(Schema.String, Draft),
  chosen: Schema.Record(Schema.String, Schema.Boolean),
  restarting: Schema.Boolean,
});
export type Stored = typeof Stored.Type;

const empty: Stored = { drafts: {}, chosen: {}, restarting: false };

const storageKey = "pico/settings-ui/unsaved";

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Stored));
const encode = Schema.encodeSync(Schema.fromJsonString(Stored));

// The window's session storage, null where the browser gives none.
const storage = () => {
  try {
    return globalThis.sessionStorage;
  } catch {
    return null;
  }
};

export const load = (): Stored => {
  const raw = storage()?.getItem(storageKey) ?? null;
  const stored = raw === null ? undefined : decode(raw);
  return stored?._tag === "Some" ? stored.value : empty;
};

// Keeps what is unsaved, and nothing when there is none.
export const save = (stored: Stored): void => {
  const store = storage();
  if (store === null) return;
  const isEmpty =
    Object.keys(stored.drafts).length === 0 &&
    Object.keys(stored.chosen).length === 0 &&
    !stored.restarting;
  try {
    if (isEmpty) store.removeItem(storageKey);
    else store.setItem(storageKey, encode(stored));
  } catch {
    // A full or refused storage only loses the memory of the changes.
  }
};
