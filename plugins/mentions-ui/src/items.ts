import { parseMentions, writeMention } from "@usepico/mentions/api";
import type { Item } from "./api.ts";

const marksFit = (label: string, marks: unknown) => {
  if (!Array.isArray(marks)) return false;
  let end = 0;
  for (const mark of marks as ReadonlyArray<unknown>) {
    if (!Array.isArray(mark)) return false;
    const [from, to] = mark as ReadonlyArray<unknown>;
    if (!Number.isInteger(from) || !Number.isInteger(to)) return false;
    if (
      (from as number) < end ||
      (from as number) >= (to as number) ||
      (to as number) > label.length
    )
      return false;
    end = to as number;
  }
  return true;
};

const writable = ({ type, id, label }: Item) => {
  const [mention, ...rest] = parseMentions(writeMention({ type, id, label }));
  return (
    rest.length === 0 &&
    mention !== undefined &&
    mention.type === type &&
    mention.id === id &&
    mention.label === label
  );
};

export const checked = (items: ReadonlyArray<Item>) => {
  const seen = new Set<string>();
  const kept: Array<Item> = [];
  const repeated: Array<string> = [];
  for (const item of items) {
    const { type, id, label, detail, marks } = (item ?? {}) as Partial<Item>;
    if (
      typeof type !== "string" ||
      typeof id !== "string" ||
      id === "" ||
      typeof label !== "string" ||
      (detail !== undefined && typeof detail !== "string") ||
      (marks !== undefined && !marksFit(label, marks)) ||
      !writable({ type, id, label })
    )
      return {
        problem:
          "an item is not { type, id, label, detail?, marks? } that a mention can hold, with a type of the form plugin/area/name",
      } as const;
    const key = `${type}\u0000${id}`;
    if (seen.has(key)) repeated.push(id);
    else {
      seen.add(key);
      kept.push(item);
    }
  }
  return { kept, repeated } as const;
};
