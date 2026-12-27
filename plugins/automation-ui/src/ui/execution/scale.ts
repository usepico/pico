import { hour, length, second } from "../time.ts";

// A stretch of the execution's time, drawn from x to y in percent of the timeline's width. One where nothing
// but waiting happens, and that is long, is drawn short, and then cut.
interface Part {
  readonly a: number;
  readonly b: number;
  readonly cut: boolean;
  readonly x: number;
  readonly y: number;
}

export interface Scale {
  readonly start: number;
  readonly parts: ReadonlyArray<Part>;
  readonly at: (time: number) => number;
  readonly time: (percent: number) => number;
}

// The widest a long wait is drawn: a seventh of the work done, and no less than 12 seconds of it.
const stillest = (work: number) => Math.max(0.15 * work, 12 * second);

export const scaleOf = (
  start: number,
  end: number,
  busy: ReadonlyArray<readonly [started: number, ended: number]>,
): Scale => {
  const gaps: Array<{ a: number; b: number; still: boolean }> = [];
  let seen = start;
  for (const [a, b] of [...busy].sort((p, q) => p[0] - q[0])) {
    if (a > seen) gaps.push({ a: seen, b: a, still: true });
    if (b > seen) gaps.push({ a: Math.max(a, seen), b, still: false });
    seen = Math.max(seen, b);
  }
  if (end > seen) gaps.push({ a: seen, b: end, still: true });
  const work = gaps.reduce((sum, gap) => (gap.still ? sum : sum + gap.b - gap.a), 0);
  const longest = stillest(work);
  const widths = gaps.map((gap) => {
    const cut = gap.still && gap.b - gap.a > longest * 1.4;
    return { ...gap, cut, width: cut ? longest : gap.b - gap.a };
  });
  const total = Math.max(
    1,
    widths.reduce((sum, gap) => sum + gap.width, 0),
  );
  let drawn = 0;
  const parts = widths.map(({ a, b, cut, width }): Part => {
    const x = (drawn / total) * 100;
    drawn += width;
    return { a, b, cut, x, y: (drawn / total) * 100 };
  });
  const last = parts.at(-1);
  return {
    start,
    parts,
    at: (time) => {
      const part = parts.find((each) => time <= each.b) ?? last;
      if (part === undefined) return 0;
      const within =
        (Math.min(Math.max(time, part.a), part.b) - part.a) / Math.max(1, part.b - part.a);
      return part.x + within * (part.y - part.x);
    },
    time: (percent) => {
      const part = parts.find((each) => percent <= each.y) ?? last;
      if (part === undefined) return start;
      return part.a + ((percent - part.x) / Math.max(0.0001, part.y - part.x)) * (part.b - part.a);
    },
  };
};

export interface Tick {
  readonly x: number;
  readonly text: string;
  readonly cut: boolean;
}

const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];

// The labels above the timeline: how long each cut stretch was, and the time at round marks of the rest, where
// a label of 74 pixels fits between its neighbors.
export const ticksOf = ({ start, parts }: Scale, width: number): ReadonlyArray<Tick> => {
  const ticks: Array<Tick> = parts
    .filter((part) => part.cut)
    .map((part) => ({ x: (part.x + part.y) / 2, text: length(part.b - part.a), cut: true }));
  const room = (74 / Math.max(120, width)) * 100;
  const kept = parts.filter((part) => !part.cut);
  const sum = kept.reduce((total, part) => total + part.b - part.a, 0);
  const every = (steps.find((step) => sum / (step * second) <= 6) ?? hour / second) * second;
  const free = (x: number) =>
    ticks.every((tick) => Math.abs(tick.x - x) > room) && x < 100 - room * 0.7;
  if (free(0)) ticks.push({ x: 0, text: "0s", cut: false });
  for (const part of kept)
    for (let t = start + Math.ceil((part.a - start) / every) * every; t < part.b; t += every) {
      const x = part.x + ((t - part.a) / (part.b - part.a)) * (part.y - part.x);
      if (t > start && free(x)) ticks.push({ x, text: length(t - start), cut: false });
    }
  return ticks;
};
