import { PluginName } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";
import type { Group, UsageApi } from "./api.ts";
import { slotMs, type Sum } from "./store.ts";

type Row = (typeof UsageApi.actions.report.output.Type)["rows"][number];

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

const lessThan = (a: unknown, b: unknown) =>
  a === b
    ? 0
    : a === null || a === undefined
      ? -1
      : b === null || b === undefined
        ? 1
        : (a as string) < (b as string)
          ? -1
          : 1;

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
// zone: every zone in use has an offset that is a multiple of 15 minutes.
export const rowsOf = (
  sums: ReadonlyArray<Sum>,
  groups: ReadonlySet<Group>,
  dayOf: (slot: number) => string,
): ReadonlyArray<Row> => {
  const merged = new Map<string, { keys: Record<string, unknown>; row: Row }>();
  for (const sum of sums) {
    const keys: Record<string, unknown> = {
      ...(groups.has("day") && { day: dayOf(sum.slot ?? 0) }),
      ...(groups.has("session") && { session: sum.session ?? null }),
      ...(groups.has("cwd") && { cwd: sum.cwd ?? null }),
      ...(groups.has("source") && { source: sum.source }),
      ...(groups.has("purpose") && { purpose: sum.purpose }),
      ...(groups.has("model") && {
        provider: sum.provider,
        model: sum.model,
        effort: sum.effort ?? null,
      }),
    };
    const id = JSON.stringify(keys);
    const held = merged.get(id)?.row;
    const usage = {
      input: (held?.usage.input ?? 0) + sum.input,
      output: (held?.usage.output ?? 0) + sum.output,
      cacheRead: (held?.usage.cacheRead ?? 0) + sum.cacheRead,
      cacheWrite: (held?.usage.cacheWrite ?? 0) + sum.cacheWrite,
    };
    const row: Row = {
      ...(typeof keys.day === "string" && { day: keys.day }),
      ...("session" in keys && {
        session: keys.session === null ? null : SessionId.make(keys.session as string),
      }),
      ...("cwd" in keys && { cwd: keys.cwd as string | null }),
      ...("source" in keys && { source: PluginName.make(keys.source as string) }),
      ...("purpose" in keys && { purpose: keys.purpose as string }),
      ...("provider" in keys && {
        model: {
          provider: keys.provider as string,
          model: keys.model as string,
          ...(keys.effort === null ? {} : { effort: keys.effort as string }),
        },
      }),
      requests: (held?.requests ?? 0) + sum.requests,
      usage,
    };
    merged.set(id, { keys, row });
  }
  return [...merged.values()]
    .toSorted((a, b) => {
      for (const field of order) {
        const c = lessThan(a.keys[field], b.keys[field]);
        if (c !== 0) return c;
      }
      return 0;
    })
    .map(({ row }) => row);
};
