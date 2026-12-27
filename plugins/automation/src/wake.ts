import type * as Effect from "effect/Effect";

export type Wake = (woken: ReadonlyArray<string>) => Effect.Effect<void>;

// What a stream listens to, and what a write wakes. A write wakes only the streams whose answer it can change.
export const keys = {
  // An execution starts, ends or is deleted, for every list.
  executions: "executions",
  automation: (automation: string) => `automation ${automation}`,
  // Its row, steps, slots and children.
  execution: (id: string) => `execution ${id}`,
  // A slot of the group is taken or given back.
  group: (group: string) => `group ${group}`,
  // A step or slot of any execution changes, for what overview says each execution does.
  activity: "activity",
  lines: (id: string) => `lines ${id}`,
  due: "due",
};

interface Placed {
  readonly id: string;
  readonly automation: string;
  readonly parent: string | null;
}

export const wakeKeys = {
  // The execution starts, ends or is deleted. Its parent lists it among its children.
  execution: ({ id, automation, parent }: Placed) => [
    keys.executions,
    keys.automation(automation),
    keys.execution(id),
    ...(parent === null ? [] : [keys.execution(parent)]),
  ],
  step: (id: string) => [keys.activity, keys.execution(id)],
  slots: (id: string, groups: ReadonlyArray<string>) => [
    ...wakeKeys.step(id),
    ...groups.map(keys.group),
  ],
};
