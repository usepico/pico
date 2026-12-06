import { baselineKey } from "./mutate-catchers.ts";
import type { Mutant } from "./mutate-runner.ts";

export interface Shard {
  readonly index: number;
  readonly count: number;
}

export const parseShard = (text: string): Shard | undefined => {
  const match = /^([1-9]\d*)\/([1-9]\d*)$/u.exec(text);
  if (match === null) return undefined;
  const index = Number(match[1]);
  const count = Number(match[2]);
  return index <= count ? { index, count } : undefined;
};

export const shardOf = (
  mutants: ReadonlyArray<Mutant>,
  { index, count }: Shard,
): ReadonlyArray<Mutant> => {
  const catchers = [...new Set(mutants.map(({ catcher }) => baselineKey(catcher)))];
  const mine = new Set(catchers.filter((_, turn) => turn % count === index - 1));
  return mutants.filter(({ catcher }) => mine.has(baselineKey(catcher)));
};
