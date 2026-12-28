import type { ActionName } from "@usepico/kernel-api";
import type { Pattern, Profile, Rules } from "./api.ts";
import type { Held } from "./store.ts";

const matches = (action: ActionName) => (pattern: Pattern) =>
  pattern.endsWith("/*") ? action.startsWith(pattern.slice(0, -1)) : action === pattern;

const visible = ({ allow, deny = [], off = [] }: Rules, action: ActionName) =>
  (allow === undefined || allow.some(matches(action))) &&
  !deny.some(matches(action)) &&
  !off.some((plugin) => action.startsWith(`${plugin}/`));

export interface Defined {
  readonly profiles: ReadonlyMap<string, Profile>;
  readonly shared: ReadonlyArray<string>;
}

export const definedOf = (all: ReadonlyArray<Profile>): Defined => {
  const counts = new Map<string, number>();
  for (const { name } of all) counts.set(name, (counts.get(name) ?? 0) + 1);
  return {
    profiles: new Map(
      all.filter(({ name }) => counts.get(name) === 1).map((profile) => [profile.name, profile]),
    ),
    shared: [...counts].filter(([, count]) => count > 1).map(([name]) => name),
  };
};

export const namesOf = ({ own, limits }: Held): ReadonlyArray<string> => [
  ...new Set(own === undefined ? limits : [own, ...limits]),
];

export const visibleUnder = (rules: ReadonlyArray<Rules>, action: ActionName) =>
  rules.every((profile) => visible(profile, action));
