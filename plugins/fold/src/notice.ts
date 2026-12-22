import type * as DateTime from "effect/DateTime";
import type { LoopEntry } from "@usepico/loop/api";
import { localTime } from "@usepico/time-text";
import type { Seq } from "@usepico/transcript/api";
import type { Version as VersionId } from "./api.ts";
import { utf8Length } from "./utf8.ts";

const noticeCap = 8192;

export type Version =
  | {
      readonly _tag: "Written";
      readonly id: VersionId;
      readonly key: string;
      readonly anchor: Seq;
      readonly at: number;
      readonly summary: string;
      readonly body: boolean;
    }
  | {
      readonly _tag: "Invalidated";
      readonly id: VersionId;
      readonly key: string;
      readonly anchor: Seq;
    };

export type Written = Extract<Version, { readonly _tag: "Written" }>;

export const shownOf = (
  versions: ReadonlyArray<Version>,
  entries: ReadonlyArray<LoopEntry>,
): ReadonlyArray<Written> => {
  const seqs = new Set<number>(entries.map(({ seq }) => seq));
  const newest = new Map<string, Version>();
  for (const version of versions) {
    if (!seqs.has(version.anchor)) continue;
    const held = newest.get(version.key);
    if (held === undefined || held.id < version.id) newest.set(version.key, version);
  }
  return [...newest.values()]
    .filter((version): version is Written => version._tag === "Written")
    .toSorted((a, b) => b.id - a.id);
};

export const lineOf = (version: Pick<Written, "key" | "id" | "summary" | "body">, label: string) =>
  `${version.key} #${version.id} (${label}): ${version.summary}${version.body ? " [body]" : ""}`;

const open = "<ledger>";
const close = "</ledger>";

export const noticeText = (
  shown: ReadonlyArray<Written>,
  zone: DateTime.TimeZone,
): string | undefined => {
  const lines: Array<string> = [];
  let size = utf8Length(open) + 1 + utf8Length(close);
  for (const version of shown) {
    const line = lineOf(version, localTime(version.at, zone));
    size += utf8Length(line) + 1;
    if (size > noticeCap) break;
    lines.push(line);
  }
  return lines.length === 0 ? undefined : [open, ...lines, close].join("\n");
};
