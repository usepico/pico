import * as DateTime from "effect/DateTime";
export const publishedVersionPattern = /^\d{4}\.[1-9]\d{2,3}\.(?:0|[1-9]\d*)$/u;

export const publishedVersion = (now: DateTime.DateTime, tags: ReadonlyArray<string>): string => {
  const { year, month, day: date } = DateTime.toPartsUtc(now);
  const day = `${year}.${month * 100 + date}`;
  const taken = tags.flatMap((tag) => {
    const [prefix, serial] = [
      tag.slice(0, tag.lastIndexOf(".")),
      tag.slice(tag.lastIndexOf(".") + 1),
    ];
    return publishedVersionPattern.test(tag) && prefix === day ? [Number(serial)] : [];
  });
  return `${day}.${taken.length === 0 ? 0 : Math.max(...taken) + 1}`;
};
