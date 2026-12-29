export const publishedVersionPattern = /^\d{4}\.[1-9]\d{2,3}\.(?:0|[1-9]\d*)$/u;

export const publishedVersion = (now: Date, tags: ReadonlyArray<string>): string => {
  const day = `${now.getUTCFullYear()}.${(now.getUTCMonth() + 1) * 100 + now.getUTCDate()}`;
  const taken = tags.flatMap((tag) => {
    const [prefix, serial] = [
      tag.slice(0, tag.lastIndexOf(".")),
      tag.slice(tag.lastIndexOf(".") + 1),
    ];
    return publishedVersionPattern.test(tag) && prefix === day ? [Number(serial)] : [];
  });
  return `${day}.${taken.length === 0 ? 0 : Math.max(...taken) + 1}`;
};
