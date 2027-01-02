import type { Offline } from "../queries.ts";
import type { Seen } from "../page-queries.ts";

type Answer = typeof Seen.Type | typeof Offline.Type;

const showsView = (seen: Answer) => seen._tag === "Seen" && seen.state._tag === "Found";

export const dropsView = (
  last: { readonly path: string; readonly seen: Answer } | null,
  path: string,
  seen: Answer,
) => last?.path === path && showsView(last.seen) && !showsView(seen);
