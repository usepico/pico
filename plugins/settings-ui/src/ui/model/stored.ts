import * as Schema from "effect/Schema";
import { Draft } from "./draft.ts";

// What a window keeps in its sessionStorage, which a reload and a closed tab leave and a closed window
// takes: the changes not saved yet on both pages, and how far a restart of pico has come: asked for, or
// asked for and seen gone. Every Settings tab of the window reads and writes this one record.
export const Stored = Schema.Struct({
  drafts: Schema.Record(Schema.String, Draft),
  chosen: Schema.Record(Schema.String, Schema.Boolean),
  restart: Schema.Literals(["none", "asked", "gone"]),
});
export type Stored = typeof Stored.Type;

export type Unsaved = Pick<Stored, "drafts" | "chosen">;

const empty: Stored = { drafts: {}, chosen: {}, restart: "none" };

const storageKey = "pico/settings-ui/unsaved";

// Dispatched on the window each time the record changes, so that every Settings tab reads it again.
export const changedEvent = "pico/settings-ui/unsaved-changed";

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

// Writes the record at once, and nothing when there is none to keep. A record that is already there as it
// is leaves no trace, so that a tab told of a change does not tell the others again.
const write = (stored: Stored): void => {
  const store = storage();
  if (store === null) return;
  const isEmpty =
    Object.keys(stored.drafts).length === 0 &&
    Object.keys(stored.chosen).length === 0 &&
    stored.restart === "none";
  try {
    const before = store.getItem(storageKey);
    if (isEmpty) store.removeItem(storageKey);
    else store.setItem(storageKey, encode(stored));
    if (before !== (isEmpty ? null : encode(stored)))
      globalThis.dispatchEvent(new Event(changedEvent));
  } catch {
    // A full or refused storage only loses the memory of the changes.
  }
};

export const keep = (unsaved: Unsaved): void => write({ ...load(), ...unsaved });

export const keepRestart = (restart: Stored["restart"]): void => write({ ...load(), restart });
