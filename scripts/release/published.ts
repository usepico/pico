import * as DateTime from "effect/DateTime";

export const publishedVersionPattern = /^\d{4}\.[1-9]\d{2,3}\.(?:0|[1-9]\d*)$/u;

export const publishedVersion = (now: DateTime.DateTime, tags: ReadonlyArray<string>): string => {
  const { year, month, day } = DateTime.toPartsUtc(now);
  const date = `${year}.${month * 100 + day}`;
  const taken = tags.flatMap((tag) => {
    const [prefix, serial] = [
      tag.slice(0, tag.lastIndexOf(".")),
      tag.slice(tag.lastIndexOf(".") + 1),
    ];
    return publishedVersionPattern.test(tag) && prefix === date ? [Number(serial)] : [];
  });
  return `${date}.${taken.length === 0 ? 0 : Math.max(...taken) + 1}`;
};

const partsOf = (version: string): ReadonlyArray<number> => version.split(".").map(Number);

export const compareVersions = (a: string, b: string): number => {
  const [left, right] = [partsOf(a), partsOf(b)];
  for (const [index, part] of left.entries()) {
    const other = right[index] ?? 0;
    if (part !== other) return part - other;
  }
  return 0;
};

export const newestVersion = (tags: ReadonlyArray<string>): string | undefined =>
  tags
    .filter((tag) => publishedVersionPattern.test(tag))
    .toSorted(compareVersions)
    .at(-1);
