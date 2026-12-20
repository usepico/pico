import type { LoopEntry } from "@usepico/loop/api";
import type { Seq } from "@usepico/transcript/api";
import type { Version as VersionId } from "./api.ts";
import { utf8Length } from "./utf8.ts";

const noticeCap = 8192;

// One version of a memory entry: a written entry, or the forget of its key.
export type Version =
  | {
      readonly _tag: "Written";
      readonly id: VersionId;
      readonly key: string;
      readonly anchor: Seq;
      readonly summary: string;
      readonly body?: string;
    }
  | { readonly _tag: "Forgot"; readonly id: VersionId; readonly key: string; readonly anchor: Seq };

type Written = Extract<Version, { readonly _tag: "Written" }>;

// Of the versions whose anchor is among seqs, the newest of each key, unless it is a forget; newest
// first.
const visible = (
  versions: ReadonlyArray<Version>,
  seqs: ReadonlySet<number>,
): ReadonlyArray<Written> => {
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

const runLabel = (runs: number) =>
  runs === 0 ? "this run" : runs === 1 ? "1 run ago" : `${runs} runs ago`;

const lineOf = (version: Written, runs: number) =>
  `${version.key} #${version.id} (${runLabel(runs)}): ${version.summary}${version.body === undefined ? "" : " [body]"}`;

const open = "<memory>";
const close = "</memory>";

// The memory notice for a request with these entries: a line per visible entry, newest first, as
// many as fit in noticeCap bytes; undefined when none does.
export const noticeText = (
  versions: ReadonlyArray<Version>,
  entries: ReadonlyArray<LoopEntry>,
): string | undefined => {
  const starts = entries.filter(({ kind }) => kind === "run-start").map(({ seq }) => seq);
  const shown = visible(versions, new Set(entries.map(({ seq }) => seq)));
  const lines: Array<string> = [];
  let size = utf8Length(open) + 1 + utf8Length(close);
  for (const version of shown) {
    const line = lineOf(version, starts.filter((seq) => seq > version.anchor).length);
    size += utf8Length(line) + 1;
    if (size > noticeCap) break;
    lines.push(line);
  }
  return lines.length === 0 ? undefined : [open, ...lines, close].join("\n");
};
