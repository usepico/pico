import type * as Effect from "effect/Effect";

export type Wake = (woken: ReadonlyArray<string>) => Effect.Effect<void>;

export const keys = {
  executions: "executions",
  automation: (automation: string) => `automation ${automation}`,
  execution: (id: string) => `execution ${id}`,
  group: (group: string) => `group ${group}`,
  activity: "activity",
  lines: (id: string) => `lines ${id}`,
  due: "due",
  deleted: "deleted",
};

interface Placed {
  readonly id: string;
  readonly automation: string;
  readonly parent: string | null;
}

export const wakeKeys = {
  execution: ({ id, automation, parent }: Placed) => [
    keys.executions,
    keys.automation(automation),
    keys.execution(id),
    ...(parent === null ? [] : [keys.execution(parent)]),
  ],
  deleted: (placed: Placed) => [...wakeKeys.execution(placed), keys.deleted],
  step: (id: string) => [keys.activity, keys.execution(id)],
  slots: (id: string, groups: ReadonlyArray<string>) => [
    ...wakeKeys.step(id),
    ...groups.map(keys.group),
  ],
};
