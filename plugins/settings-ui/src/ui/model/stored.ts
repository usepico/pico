import * as Schema from "effect/Schema";
import { Draft } from "./draft.ts";

// What a window keeps in its sessionStorage, which a reload and a closed tab leave and a closed window
// takes. Each page has a record of its own, so that a tab writes only what it owns: the changes not saved yet
// with how many the page counts, which the tab's title shows. A third record holds how far a restart of pico
// has come, which both pages share: "back" is pico being back until the notice of it ends, with the time it
// began, which a page that loads meanwhile shows too, and "failed" is a restart that ended without pico coming back, which a tab that is
// still waiting leaves at once.
const Settings = Schema.Struct({
  drafts: Schema.Record(Schema.String, Draft),
  count: Schema.Int,
});

const Plugins = Schema.Struct({
  chosen: Schema.Record(Schema.String, Schema.Boolean),
  count: Schema.Int,
});

export const Restarted = Schema.Literals(["none", "asked", "gone", "back", "failed"]);
export type Restarted = typeof Restarted.Type;

// Dispatched on the window each time a record changes, so that every tab reads its records again.
export const changedEvent = "pico/settings-ui/unsaved-changed";

// The window's session storage, null where the browser gives none.
const storage = () => {
  try {
    return globalThis.sessionStorage;
  } catch {
    return null;
  }
};

// A record under a key, which holds `empty` while nothing is kept.
const record = <S extends Schema.Codec<unknown, unknown>>(
  key: string,
  schema: S,
  empty: S["Type"],
) => {
  const decode = Schema.decodeUnknownOption(Schema.fromJsonString(schema));
  const encode = Schema.encodeSync(
    Schema.fromJsonString(schema) as Schema.Codec<S["Type"], string>,
  );
  const nothing = encode(empty);
  return {
    load: (): S["Type"] => {
      const raw = storage()?.getItem(key) ?? null;
      const stored = raw === null ? undefined : decode(raw);
      return stored?._tag === "Some" ? stored.value : empty;
    },
    // Writes the record at once, and nothing when it is already as it is, so that a tab told of a change does
    // not tell the others again.
    keep: (value: S["Type"]): void => {
      const store = storage();
      if (store === null) return;
      const text = encode(value);
      try {
        if (store.getItem(key) === (text === nothing ? null : text)) return;
        if (text === nothing) store.removeItem(key);
        else store.setItem(key, text);
        globalThis.dispatchEvent(new Event(changedEvent));
      } catch {
        // A full or refused storage only loses the memory of the changes.
      }
    },
  };
};

export const settingsRecord = record("pico/settings-ui/settings", Settings, {
  drafts: {},
  count: 0,
});
export const pluginsRecord = record("pico/settings-ui/plugins", Plugins, {
  chosen: {},
  count: 0,
});
export const restartRecord = record(
  "pico/settings-ui/restart",
  Schema.Struct({ restart: Restarted, at: Schema.Finite }),
  { restart: "none", at: 0 },
);

// How long a page that opens shows that pico is back, which is how long the window gives its plugins to load.
const backShownFor = 10_000;

// @effect-diagnostics-next-line globalDate:off -- plain synchronous code of a page's update, outside any Effect
const now = () => Date.now();

export const keepRestart = (restart: Restarted): void =>
  restartRecord.keep({ restart, at: restart === "back" ? now() : 0 });

// The restart the record holds, where a "back" that is older than a page's start is no restart at all.
export const recordedRestart = (): Restarted => {
  const { restart, at } = restartRecord.load();
  return restart === "back" && now() - at > backShownFor ? "none" : restart;
};
