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
