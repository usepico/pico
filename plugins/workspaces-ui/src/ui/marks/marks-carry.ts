import type { SessionId } from "@usepico/transcript/api";
import type { Marked } from "./marks.ts";

// pico/unread lists no archived session, so a session that comes back has no mark until its next list. The mark it
// had when it was archived stands in until then, or for two seconds once it is back, as that list may never come.
const carriedFor = 2000;

export interface Carry {
  readonly kept: Map<SessionId, { readonly mark: Marked[number]["mark"]; back: number | null }>;
  list: Marked;
  hidden: ReadonlySet<SessionId>;
}

export const noMarks: Marked = [];

export const marksWithCarry = (
  carry: Carry,
  list: Marked,
  hidden: ReadonlySet<SessionId>,
  now: number,
) => {
  for (const session of hidden) {
    const had = carry.list.find((each) => each.session === session);
    if (!carry.hidden.has(session) && had !== undefined)
      carry.kept.set(session, { mark: had.mark, back: null });
  }
  const marks = new Map(list.map(({ session, mark }) => [session, mark] as const));
  for (const [session, kept] of carry.kept) {
    if (hidden.has(session)) continue;
    kept.back ??= now;
    if (list !== carry.list || now - kept.back >= carriedFor) carry.kept.delete(session);
    else if (!marks.has(session)) marks.set(session, kept.mark);
  }
  carry.list = list;
  carry.hidden = hidden;
  return marks;
};

export const expiresIn = (carry: Carry, now: number) => {
  const backs = [...carry.kept.values()].flatMap(({ back }) => (back === null ? [] : [back]));
  return backs.length === 0 ? undefined : Math.min(...backs) + carriedFor - now;
};
