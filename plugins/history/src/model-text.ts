import type * as DateTime from "effect/DateTime";
import { localTime } from "@usepico/time-text";
import type { SessionId } from "@usepico/transcript/api";
import { type Hit, shownLength } from "./api.ts";
import type { Message } from "./store.ts";

const heading = (message: Omit<Message, "session" | "text">, zone: DateTime.TimeZone) =>
  [
    `#${message.seq}`,
    localTime(message.at, zone),
    message.role,
    ...(message.from === undefined ? [] : [`from ${message.from}`]),
  ].join(" ");

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

export interface SearchShown {
  readonly matched: ReadonlyArray<{ readonly message: Message; readonly hit: Hit }>;
  readonly total: number;
  readonly offset: number;
  readonly order: "relevance" | "newest";
  readonly onePerSession: boolean;
  readonly own: SessionId | undefined;
  readonly indexing: boolean;
  readonly zone: DateTime.TimeZone;
}

const stillIndexing = {
  search: "Matches may be missing because messages are still being indexed; search again shortly.",
  read: "Messages may be missing because they are still being indexed; read again shortly.",
};

// The first line: its first sentence, the note when there is one, then the other sentences.
const firstLine = (
  [sentence, ...others]: readonly [string, ...ReadonlyArray<string>],
  note: string | undefined,
) => [sentence, ...(note === undefined ? [] : [note]), ...others].join(" ");

export const searchText = ({
  matched,
  total,
  offset,
  order,
  onePerSession,
  own,
  indexing,
  zone,
}: SearchShown) => {
  const note = indexing ? stillIndexing.search : undefined;
  if (total === 0) return firstLine(["No match."], note);
  if (matched.length === 0)
    return firstLine(
      [
        onePerSession
          ? `No session after the first ${offset}; there are ${total}.`
          : `No match after the first ${offset}; there are ${total}.`,
      ],
      note,
    );
  const next = offset + matched.length;
  const first = firstLine(
    [
      onePerSession
        ? `Sessions ${offset + 1}-${next} of ${total}, ${order === "relevance" ? "best" : "newest"} match of each first.`
        : `Matches ${offset + 1}-${next} of ${total}, ${order === "relevance" ? "best" : "newest"} first.`,
      ...(next < total ? [`offset: ${next} shows the next ones.`] : []),
      "history_read {session, around: seq} shows a match in its conversation.",
    ],
    note,
  );
  return [
    first,
    ...matched.map(
      ({ message, hit }) =>
        `${hit.session} ${heading(message, zone)}${hit.session === own ? " (this session)" : ""}\n${hit.snippet}`,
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

export const readText = (
  messages: ReadonlyArray<Message>,
  more: boolean,
  how: ReadShown,
  indexing: boolean,
  zone: DateTime.TimeZone,
) => {
  const note = indexing ? stillIndexing.read : undefined;
  const last = messages.at(-1);
  if (last === undefined)
    return firstLine(
      [how._tag === "Around" ? `No messages around #${how.around}.` : "No messages."],
      note,
    );
  const count = plural(messages.length, "message");
  const first = firstLine(
    how._tag === "Around"
      ? [
          `${count} around #${how.around}.`,
          ...(more ? ["More lie beyond them; a larger window, after or before shows them."] : []),
        ]
      : how.order === "asc"
        ? [`${count}, oldest first.`, ...(more ? [`after: ${last.seq} reads on.`] : [])]
        : [
            `${count}, newest first.`,
            ...(more ? [`before: ${last.seq} with order: desc reads further back.`] : []),
          ],
    note,
  );
  return [
    first,
    ...messages.map((message) => `${heading(message, zone)}\n${shown(message.text)}`),
  ].join("\n\n");
};
