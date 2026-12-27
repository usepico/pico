import * as Schema from "effect/Schema";
import { Seq, SessionId } from "@usepico/transcript/api";
import { Answer } from "../api.ts";

// What the device keeps of an ask that is open: the answers not sent yet and whether the user
// closed the card.
export const Stored = Schema.Struct({ answers: Schema.Array(Answer), closed: Schema.Boolean });
export type Stored = typeof Stored.Type;

const prefix = (session: SessionId) => `pico/ask/${session}/`;
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Stored));

// The storage of the device, null where the browser gives none.
const storage = () => {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
};

export const load = (session: SessionId, ask: Seq): Stored | null => {
  const raw = storage()?.getItem(`${prefix(session)}${ask}`) ?? null;
  const stored = raw === null ? undefined : decode(raw);
  return stored?._tag === "Some" ? stored.value : null;
};

export const save = (session: SessionId, ask: Seq, stored: Stored) => {
  try {
    storage()?.setItem(`${prefix(session)}${ask}`, JSON.stringify(stored));
  } catch {
    // A full or refused storage keeps the answers in the card only.
  }
};

// Drops what the device holds for every ask of the session but the open one, if any.
export const keepOnly = (session: SessionId, open: Seq | null) => {
  const store = storage();
  if (store === null) return;
  const keys = Array.from({ length: store.length }, (_, at) => store.key(at) ?? "");
  for (const key of keys)
    if (key.startsWith(prefix(session)) && key !== `${prefix(session)}${open}`)
      store.removeItem(key);
};
