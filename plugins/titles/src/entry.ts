import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const titleKind = "title";

const Stored = Schema.Struct({ title: Schema.String });

const decodeStored = Schema.decodeUnknownOption(Stored);

export const newTitle = (title: string) =>
  ({ kind: titleKind, key: titleKind, data: { title } }) as const;

export const storedIn = (data: unknown): string | undefined => {
  const stored = Option.getOrUndefined(decodeStored(data));
  return stored === undefined || stored.title.trim() === "" ? undefined : stored.title;
};
