const longest = 1_000;
const characters = new Intl.Segmenter();

const bounded = (line: string) =>
  line.length <= longest
    ? line
    : line.slice(0, characters.segment(line).containing(longest)?.index || longest);

export const titleOf = ({
  text,
  images = [],
}: {
  readonly text: string;
  readonly images?: ReadonlyArray<unknown>;
}): string | null => {
  const [line = ""] = /^.*/u.exec(text.trim()) ?? [];
  if (line !== "") return bounded(line.trimEnd());
  if (images.length === 0) return null;
  return images.length === 1 ? "1 image" : `${images.length} images`;
};
