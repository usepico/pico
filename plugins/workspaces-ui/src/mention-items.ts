import { type Mark, matchItems } from "@usepico/palette-ui/api";
import { namedMentions } from "@usepico/mentions/api";
import { bounded } from "@usepico/titles/api";
import type { SessionId } from "@usepico/transcript/api";
import { sinceLine } from "./age.ts";
import { createdOf } from "./groups.ts";
import { recentCount, searchedCount, type SessionRow } from "./palette.ts";

const labelLength = 60;
const ellipsis = "\u2026";

const cut = (title: string, marks: ReadonlyArray<Mark>) => {
  if (title.length <= labelLength) return { label: title, marks };
  const kept = bounded(title, labelLength - ellipsis.length);
  return {
    label: kept + ellipsis,
    marks: marks.flatMap(([from, to]): ReadonlyArray<Mark> =>
      from < kept.length ? [[from, Math.min(to, kept.length)]] : [],
    ),
  };
};

// Matches over the whole readable title, so a word past the cut still finds its session, and shows the title
// cut to a label.
export const mentionItems = (
  query: string,
  rows: ReadonlyArray<SessionRow>,
  current: SessionId,
  now: number,
) => {
  const readable = rows
    .filter(({ id, draft }) => !draft && id !== current)
    .map(({ id, label, detail }) => ({ id, label: namedMentions(label), detail }));
  const found =
    query.trim() === ""
      ? readable.slice(0, recentCount).map((row) => ({ ...row, marks: [] as ReadonlyArray<Mark> }))
      : matchItems(query, readable).slice(0, searchedCount);
  const shown = found.map(({ id, label, detail, marks }) => ({
    id,
    detail,
    ...cut(label, marks),
  }));
  const same = (a: (typeof shown)[number], b: (typeof shown)[number]) =>
    a.label === b.label && a.detail === b.detail;
  const started = (row: (typeof shown)[number]) =>
    `${row.detail} \u00b7 ${sinceLine({ lastMessage: createdOf(row.id), created: createdOf(row.id) }, now)}`;
  const told = shown.map((row) =>
    shown.filter((other) => same(row, other)).length > 1 ? { ...row, detail: started(row) } : row,
  );
  return told.map((row) => ({
    ...row,
    detail:
      told.filter((other) => other.id !== row.id && same(row, other)).length > 0
        ? `${row.detail} \u00b7 ${row.id.slice(-4)}`
        : row.detail,
  }));
};
