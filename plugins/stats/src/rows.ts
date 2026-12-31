import { PluginName } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";
import type { Group, StatsApi } from "./api.ts";
import { slotMs, type Sum } from "./store.ts";

type Row = (typeof StatsApi.actions.report.output.Type)["rows"][number];

const order = [
  "day",
  "session",
  "cwd",
  "source",
  "purpose",
  "provider",
  "model",
  "effort",
] as const;

const lessThan = (a: string | null | undefined, b: string | null | undefined) =>
  a === b ? 0 : a == null ? -1 : b == null ? 1 : a < b ? -1 : 1;

export const dayLabeler = (timeZone: string) => {
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return (slot: number) => format.format(slot * slotMs);
};

// Requests are summed in 15-minute slots, and a slot belongs to the day its start falls on in the
// zone. That is exact while the zone's offset is a multiple of 15 minutes, which holds for every
// supported zone from 2000 on and fails for some zones earlier, such as Africa/Monrovia into 1972.
export const rowsOf = (
  sums: ReadonlyArray<Sum>,
  groups: ReadonlySet<Group>,
  dayOf: (slot: number) => string,
): ReadonlyArray<Row> => {
  const merged = new Map<string, DaySum>();
  for (const { slot, ...sum } of sums) {
    const day = groups.has("day") ? dayOf(slot ?? 0) : undefined;
    const key = JSON.stringify([
      day,
      sum.session,
      sum.cwd,
      sum.source,
      sum.purpose,
      sum.provider,
      sum.model,
      sum.effort,
    ]);
    const held = merged.get(key);
    merged.set(key, {
      ...sum,
      ...(day === undefined ? {} : { day }),
      requests: (held?.requests ?? 0) + sum.requests,
      input: (held?.input ?? 0) + sum.input,
      output: (held?.output ?? 0) + sum.output,
      cacheRead: (held?.cacheRead ?? 0) + sum.cacheRead,
      cacheWrite: (held?.cacheWrite ?? 0) + sum.cacheWrite,
      cost:
        held === undefined
          ? sum.cost
          : held.cost === null || sum.cost === null
            ? null
            : held.cost + sum.cost,
    });
  }
  return [...merged.values()]
    .toSorted((a, b) => {
      for (const field of order) {
        const c = lessThan(a[field], b[field]);
        if (c !== 0) return c;
      }
      return 0;
    })
    .map(rowOf);
};

type DaySum = Omit<Sum, "slot"> & { readonly day?: string };

const rowOf = (sum: DaySum): Row => ({
  ...(sum.day !== undefined && { day: sum.day }),
  ...(sum.session !== undefined && {
    session: sum.session === null ? null : SessionId.make(sum.session),
  }),
  ...(sum.cwd !== undefined && { cwd: sum.cwd }),
  ...(sum.source !== undefined && { source: PluginName.make(sum.source) }),
  ...(sum.purpose !== undefined && { purpose: sum.purpose }),
  ...(sum.provider !== undefined &&
    sum.model !== undefined && {
      model: {
        provider: sum.provider,
        model: sum.model,
        ...(sum.effort == null ? {} : { effort: sum.effort }),
      },
    }),
  requests: sum.requests,
  usage: {
    input: sum.input,
    output: sum.output,
    cacheRead: sum.cacheRead,
    cacheWrite: sum.cacheWrite,
    ...(sum.cost !== null && { cost: sum.cost }),
  },
});
