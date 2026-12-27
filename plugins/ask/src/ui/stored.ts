import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Seq, SessionId } from "@usepico/transcript/api";
import { Answer } from "../api.ts";

// What the device keeps of an ask that is open: the answers not sent yet and whether the user
// closed the card.
export const Stored = Schema.Struct({ answers: Schema.Array(Answer), closed: Schema.Boolean });
export type Stored = typeof Stored.Type;

const prefix = (session: SessionId) => `pico/ask/${session}/`;
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Stored));
const encode = Schema.encodeSync(Schema.fromJsonString(Stored));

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

export const save = (session: SessionId, ask: Seq, stored: Stored) =>
  Effect.try(() => storage()?.setItem(`${prefix(session)}${ask}`, encode(stored))).pipe(
    Effect.catch((cause) =>
      Effect.logWarning(`the device refused to keep the answers: ${String(cause)}`),
    ),
  );

// Drops what the device holds for the asks of the session that the entries reach, but the open one,
// if any. An ask the device has not loaded yet is newer than the entries and stays.
export const keepOnly = (session: SessionId, open: Seq | null, newest: number) => {
  const store = storage();
  if (store === null) return;
  const keys = Array.from({ length: store.length }, (_, at) => store.key(at) ?? "");
  for (const key of keys) {
    if (!key.startsWith(prefix(session))) continue;
    const ask = Number(key.slice(prefix(session).length));
    if (ask <= newest && ask !== open) store.removeItem(key);
  }
};
