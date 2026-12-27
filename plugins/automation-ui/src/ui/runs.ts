import type { AutomationApi, Summary } from "@usepico/automation/api";
import { shortName } from "./names.ts";
import { when } from "./time.ts";

export type Status = Summary["status"];

// An execution of a cron has the id <automation>@<its due time>.
export const isScheduled = ({ id, automation }: Pick<Summary, "id" | "automation">) =>
  id.startsWith(`${automation}@`);

// Without a label an execution goes by its time, and by how it started, or by its automation when its time is
// not known.
export const nameOf = (
  execution: Pick<Summary, "id" | "automation" | "label"> & { readonly started: number | null },
  now: number,
) =>
  execution.label ??
  (execution.started === null
    ? shortName(execution.automation)
    : isScheduled(execution)
      ? when(execution.started, now)
      : `Started ${when(execution.started, now)}`);

const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

// The time an id stands for: the due time in the id of a cron run, the time a ULID was made at.
const timeInId = ({ id, automation }: Pick<Summary, "id" | "automation">) => {
  if (isScheduled({ id, automation })) {
    const due = Date.parse(id.slice(automation.length + 1));
    return Number.isNaN(due) ? null : due;
  }
  if (!/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u.test(id)) return null;
  return id
    .slice(0, 10)
    .split("")
    .reduce((time, char) => time * 32 + alphabet.indexOf(char), 0);
};

// A reference holds no start time. A running execution has its own in the overview; the id of the others may.
export const startedOfRef = (
  ref: Pick<Summary, "id" | "automation">,
  running: ReadonlyArray<Pick<Summary, "id" | "started">>,
) => running.find(({ id }) => id === ref.id)?.started ?? timeInId(ref);

export const titleOf = (
  execution: Pick<Summary, "id" | "automation" | "label"> & { readonly started: number | null },
  now: number,
) => execution.label ?? `${shortName(execution.automation)}, ${nameOf(execution, now)}`;

export type Row =
  | { readonly _tag: "One"; readonly execution: Summary }
  | { readonly _tag: "Folded"; readonly executions: ReadonlyArray<Summary> };

// Executions that a cron started and that succeeded are what was expected, so three or more in a row are
// one line. Anything else stands alone.
export const rowsOf = (newestFirst: ReadonlyArray<Summary>): ReadonlyArray<Row> => {
  const rows: Array<Row> = [];
  let calm: Array<Summary> = [];
  const flush = () => {
    if (calm.length >= 3) rows.push({ _tag: "Folded", executions: calm });
    else for (const execution of calm) rows.push({ _tag: "One", execution });
    calm = [];
  };
  for (const execution of newestFirst) {
    if (isScheduled(execution) && execution.status === "succeeded") calm.push(execution);
    else {
      flush();
      rows.push({ _tag: "One", execution });
    }
  }
  flush();
  return rows;
};

export const took = ({ started, ended }: Pick<Summary, "started" | "ended">, now: number) =>
  Math.max(0, (ended ?? now) - started);

export const median = (values: ReadonlyArray<number>) =>
  [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

export interface Bar {
  readonly execution: Summary;
  // In percent of the tallest.
  readonly height: number;
}

// The bars of the newest executions, oldest first, each as tall as it took on a square root scale.
export const barsOf = (newestFirst: ReadonlyArray<Summary>, now: number): ReadonlyArray<Bar> => {
  const tallest = Math.sqrt(Math.max(1, ...newestFirst.map((each) => took(each, now))));
  return newestFirst.toReversed().map((execution) => ({
    execution,
    height: Math.max(4, (Math.sqrt(took(execution, now)) / tallest) * 100),
  }));
};

export type Overview = (typeof AutomationApi.actions.overview.output.Type)[number];
export type Running = Overview["running"][number];

export const doingText = (doing: Running["doing"]) => {
  if (doing === null) return "sleeping";
  switch (doing._tag) {
    case "WaitingForSlot":
      return `In line for ${doing.group}`;
    case "RunningStep":
      return doing.name;
    case "RunningChild":
      return shortName(doing.automation);
  }
};

export const markOf = ({
  status,
  doing,
}: Pick<Running, "status" | "doing">): "running" | "waiting" | Status =>
  status === "running" && doing?._tag === "WaitingForSlot" ? "waiting" : status;
