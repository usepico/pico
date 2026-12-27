const longest = 1_000;
const characters = new Intl.Segmenter();

const bounded = (line: string) => {
  if (line.length <= longest) return line;
  const end = characters.segment(line).containing(longest)?.index || longest;
  return line.slice(0, end).replace(/\p{Surrogate}$/u, "");
};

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
