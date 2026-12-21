import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { isForeign, LoopEntry } from "@usepico/loop/api";
import type { Entry } from "@usepico/transcript/api";

// pico/transcript/follow starts over at the first entry each time Daemon subscribes again, also in
// the middle of a group of entries, so an entry at or below the last seq before it is one the chat
// shows already.
export const withEntries = (
  held: ReadonlyArray<Entry>,
  entries: ReadonlyArray<Entry>,
): ReadonlyArray<Entry> => {
  let last = held.at(-1)?.seq ?? Number.NEGATIVE_INFINITY;
  const fresh = entries.filter(({ seq }) => {
    if (seq <= last) return false;
    last = seq;
    return true;
  });
  return fresh.length === 0 ? held : [...held, ...fresh];
};

export type Row =
  | { readonly _tag: "Input"; readonly label: string; readonly text: string }
  | { readonly _tag: "Reply"; readonly text: string; readonly calls: ReadonlyArray<string> }
  | { readonly _tag: "Kind"; readonly kind: string };

const decodeLoop = Schema.decodeUnknownOption(LoopEntry);

// What the chat shows of an entry: a person's or a plugin's input, the agent's reply, or for any
// other entry, and for one whose data pico/loop's schemas do not accept, its kind on one line.
export const rowOf = (entry: Entry): Row => {
  const decoded = Option.getOrUndefined(decodeLoop(entry));
  if (decoded === undefined || isForeign(decoded)) return { _tag: "Kind", kind: entry.kind };
  if (decoded.kind === "input")
    return {
      _tag: "Input",
      label: decoded.data.notice === true ? `Notice from ${decoded.data.from}` : "User",
      text: decoded.data.text,
    };
  if (decoded.kind === "model-result")
    return decoded.data._tag === "Error"
      ? { _tag: "Reply", text: `The model failed: ${decoded.data.error.message}`, calls: [] }
      : {
          _tag: "Reply",
          text: decoded.data.content
            .flatMap((part) => (part.type === "text" ? [part.text] : []))
            .join("\n\n"),
          calls: decoded.data.content.flatMap((part) => (part.type === "call" ? [part.name] : [])),
        };
  return { _tag: "Kind", kind: entry.kind };
};
