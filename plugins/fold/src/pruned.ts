import { isForeign, type LoopEntry } from "@usepico/loop/api";

type ReplyEntry = Extract<LoopEntry, { readonly kind: "model-result" }> & {
  readonly data: { readonly _tag: "Reply" };
};

const hasText = (entry: LoopEntry): entry is ReplyEntry =>
  !isForeign(entry) &&
  entry.kind === "model-result" &&
  entry.data._tag === "Reply" &&
  entry.data.content.some(({ type }) => type === "text");

const textOnly = ({ data: { native: _native, ...data }, ...entry }: ReplyEntry): LoopEntry => ({
  ...entry,
  data: { ...data, content: data.content.filter(({ type }) => type === "text") },
});

export const pruned = (entries: ReadonlyArray<LoopEntry>): ReadonlyArray<LoopEntry> => {
  const cut = entries.findLastIndex(
    (entry) => !isForeign(entry) && entry.kind === "run-end" && entry.data._tag === "Done",
  );
  const ended = entries.slice(0, cut + 1);
  const last = new Set<LoopEntry>();
  let reply: ReplyEntry | undefined;
  for (const entry of ended) {
    if (hasText(entry)) reply = entry;
    else if (entry.kind === "run-end") {
      if (reply !== undefined) last.add(reply);
      reply = undefined;
    }
  }
  return [
    ...ended.flatMap((entry) =>
      isForeign(entry) || entry.kind === "input"
        ? [entry]
        : hasText(entry) && last.has(entry)
          ? [textOnly(entry)]
          : [],
    ),
    ...entries.slice(cut + 1),
  ];
};
