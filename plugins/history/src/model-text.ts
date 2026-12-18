import type { SessionId } from "@usepico/transcript/api";
import { type Hit, type ReadMessage, shownLength } from "./api.ts";

// at is ISO 8601 in the daemon's local time zone, so its first 16 characters are the local minute.
const heading = (message: Omit<ReadMessage, "text">) =>
  [
    `#${message.seq}`,
    message.at.slice(0, 16).replace("T", " "),
    message.role,
    ...(message.from === undefined ? [] : [`from ${message.from}`]),
  ].join(" ");

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

export interface SearchShown {
  readonly hits: ReadonlyArray<Hit>;
  readonly total: number;
  readonly offset: number;
  readonly order: "relevance" | "newest";
  readonly own: SessionId | undefined;
}

export const searchText = ({ hits, total, offset, order, own }: SearchShown) => {
  if (total === 0) return "No match.";
  if (hits.length === 0) return `No match after the first ${offset}; there are ${total}.`;
  const next = offset + hits.length;
  const first = [
    `Matches ${offset + 1}-${next} of ${total}, ${order === "relevance" ? "best" : "newest"} first.`,
    ...(next < total ? [`offset: ${next} shows the next ones.`] : []),
    "history_read {session, around: seq} shows a match in its conversation.",
  ].join(" ");
  return [
    first,
    ...hits.map(
      (hit) =>
        `${hit.session} ${heading(hit)}${hit.session === own ? " (this session)" : ""}\n${hit.snippet}`,
    ),
  ].join("\n\n");
};

const shown = (text: string) => {
  if (text.length <= shownLength) return text;
  const code = text.charCodeAt(shownLength - 1);
  const cut = code >= 0xd800 && code <= 0xdbff ? shownLength - 1 : shownLength;
  return `${text.slice(0, cut)}\n[${text.length - cut} more characters not shown]`;
};

export type ReadShown =
  | { readonly _tag: "Around"; readonly around: number }
  | { readonly _tag: "Page"; readonly order: "asc" | "desc" };

export const readText = (messages: ReadonlyArray<ReadMessage>, more: boolean, how: ReadShown) => {
  const last = messages.at(-1);
  if (last === undefined)
    return how._tag === "Around" ? `No messages around #${how.around}.` : "No messages.";
  const count = plural(messages.length, "message");
  const first =
    how._tag === "Around"
      ? `${count} around #${how.around}.${more ? " More lie beyond them; a larger window, after or before shows them." : ""}`
      : how.order === "asc"
        ? `${count}, oldest first.${more ? ` after: ${last.seq} reads on.` : ""}`
        : `${count}, newest first.${more ? ` before: ${last.seq} with order: desc reads further back.` : ""}`;
  return [first, ...messages.map((message) => `${heading(message)}\n${shown(message.text)}`)].join(
    "\n\n",
  );
};
