// The list while Control is held: every tab by most recent use, the tab in use first when there is
// one, and the row chosen.
export interface Walk {
  readonly ids: ReadonlyArray<string>;
  readonly at: number;
  readonly used: string | undefined;
}

const wrap = (n: number, size: number) => ((n % size) + size) % size;

// The walk after a first step, or none when no tab other than the one in use is left to go to. With
// no tab in use the first step goes to the most recent tab, or the oldest one when it goes back.
export const begin = (
  ids: ReadonlyArray<string>,
  used: string | undefined,
  by: 1 | -1,
): Walk | undefined => {
  if (ids.every((id) => id === used)) return undefined;
  const from = used === undefined ? (by === 1 ? -1 : ids.length) : 0;
  return { ids, at: wrap(from + by, ids.length), used };
};

export const step = (walk: Walk, by: 1 | -1): Walk => ({
  ...walk,
  at: wrap(walk.at + by, walk.ids.length),
});

export const chosen = ({ ids, at }: Walk) => ids[at];

// The walk without the tabs that are gone. A chosen tab that is gone passes the choice to the next
// one that is left, and a walk with no tab other than the one in use left ends.
export const without = (walk: Walk, live: (id: string) => boolean): Walk | undefined => {
  const ids = walk.ids.filter(live);
  if (ids.every((id) => id === walk.used)) return undefined;
  for (let k = 0; k < walk.ids.length; k += 1) {
    const next = walk.ids[(walk.at + k) % walk.ids.length];
    if (next !== undefined && live(next)) return { ...walk, ids, at: ids.indexOf(next) };
  }
  return undefined;
};
