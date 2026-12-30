import type { Job, JobId } from "@usepico/jobs/api";

const kinds = {
  "pico/shell": "shell",
  "pico/sessions": "child",
  "pico/automation-tools": "execution",
} as const;

export type Kind = (typeof kinds)[keyof typeof kinds] | "other";

export const kindOf = (owner: string): Kind =>
  (kinds as Record<string, Kind | undefined>)[owner] ?? "other";

export const wideLimit = 3;
export const narrowWidth = 560;

export interface Arrangement {
  readonly unfolded: boolean;
  readonly opened: ReadonlyArray<JobId>;
  readonly narrow: boolean;
}

export interface Shown {
  readonly rows: ReadonlyArray<Job>;
  readonly line: string | null;
}

export const arrange = (
  jobs: ReadonlyArray<Job>,
  { unfolded, opened, narrow }: Arrangement,
): Shown => {
  const limit = narrow && jobs.length > 1 ? 0 : wideLimit;
  const rows = jobs.filter((job, at) => unfolded || at < limit || opened.includes(job.id));
  if (jobs.length <= limit) return { rows, line: null };
  if (unfolded) return { rows, line: "Show less" };
  const hidden = jobs.length - rows.length;
  return {
    rows,
    line: narrow || hidden === 0 ? `${jobs.length} running` : `${hidden} more running`,
  };
};
