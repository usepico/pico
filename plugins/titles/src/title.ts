import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Input } from "@usepico/loop/api";
import type { Entry } from "@usepico/transcript/api";
import { storedIn, titleKind } from "./entry.ts";
import { plainLine } from "./plain.ts";

const longest = 1_000;
const characters = new Intl.Segmenter();

// At most longest UTF-16 units, so also at most that many code points and graphemes, cut between graphemes.
export const bounded = (line: string, limit: number) => {
  if (line.length <= limit) return line;
  const end = characters.segment(line).containing(limit)?.index || limit;
  return line.slice(0, end).replace(/\p{Surrogate}$/u, "");
};

export const titleOf = ({
  text,
  images = [],
}: {
  readonly text: string;
  readonly images?: ReadonlyArray<unknown>;
}): string | null => {
  const trimmed = text.trim();
  const [first = ""] = /^.*/u.exec(trimmed) ?? [];
  const line = plainLine(trimmed) || first;
  if (line !== "") return bounded(line.trimEnd(), longest);
  if (images.length === 0) return null;
  return images.length === 1 ? "1 image" : `${images.length} images`;
};

const decodeInput = Schema.decodeUnknownOption(Input);
const isNotice = Schema.is(Schema.Struct({ notice: Schema.Literal(true) }));

// The stored title of a session, else the title of its first input that is not a notice. undefined
// while neither exists. It reads the entries only as far as it needs: a session with a stored title ends
// at that entry.
export const titleIn = (entries: ReadonlyArray<Entry>): string | null | undefined => {
  let first: string | null | undefined;
  for (const { kind, data } of entries) {
    if (kind === titleKind) {
      const stored = storedIn(data);
      if (stored !== undefined) return stored;
    } else if (kind === "input" && first === undefined && !isNotice(data)) {
      const input = Option.getOrNull(decodeInput(data));
      first = input && titleOf(input);
    }
  }
  return first;
};
