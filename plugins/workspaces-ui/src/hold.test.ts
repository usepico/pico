import { describe, expect, it } from "vitest";
import { SessionId } from "@usepico/transcript/api";
import type { Seen } from "./fold.ts";
import type { Group, Listed } from "./groups.ts";
import { entered, folded, type Held, orderOf, reworked, withHeld } from "./hold.ts";

const id = (n: number) => SessionId.make(`01KDVDNA006WS0A7AS7VS1T4T${"0123456789ABCDEFGH"[n]}`);
const session = (n: number, extra: Partial<Listed> = {}): Listed => ({
  id: id(n),
  title: `Title ${n}`,
  created: 1,
  lastMessage: 1,
  mark: null,
  workspace: null,
  draft: false,
  ...extra,
});
const group = (name: string, ...sessions: ReadonlyArray<Listed>): Group => ({
  id: name,
  title: name,
  sessions,
});
const range = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, n) => session(from + n));
const nobody: Seen = { current: null, focus: null };
const none = new Set<SessionId>();
const drawnIn = (held: Held, name: string) =>
  [...(held.find((each) => each.id === name)?.drawn ?? [])].sort();
const ids = (ns: ReadonlyArray<number>) => ns.map(id).sort();

describe("what a held group draws", () => {
  const start = () =>
    entered([group("a", ...range(0, 8)), group("b", ...range(8, 10))], new Set(), nobody);

  it("starts from what the groups draw when the pointer enters", () => {
    const held = start();
    expect(drawnIn(held, "a")).toStrictEqual(ids([0, 1, 2, 3, 4]));
    expect(held.find((each) => each.id === "a")?.more).toBe(true);
    expect(held.find((each) => each.id === "b")?.more).toBe(false);
    expect(
      drawnIn(entered([group("a", ...range(0, 8))], new Set(["a"]), nobody), "a"),
    ).toHaveLength(8);
  });

  it("draws a session that no group had before, and leaves a folded one folded", () => {
    const held = start();
    const now = orderOf([group("a", session(17), ...range(0, 8)), group("b", ...range(8, 10))]);
    const next = folded(held, now, none);
    expect(drawnIn(next, "a")).toStrictEqual([...ids([0, 1, 2, 3, 4]), id(17)].sort());
    expect(next.find((each) => each.id === "a")?.sessions[0]).toBe(id(17));
  });

  it("draws the sessions it is asked to bring, and keeps them drawn", () => {
    const held = start();
    const now = orderOf([group("a", ...range(0, 8)), group("b", ...range(8, 10))]);
    const next = folded(held, now, new Set([id(6)]));
    expect(drawnIn(next, "a")).toContain(id(6));
    expect(drawnIn(folded(next, now, none), "a")).toContain(id(6));
  });

  it("keeps a session that a plugin moved to another group in the group it was drawn in, folded or drawn as it was", () => {
    const held = start();
    const moved = [
      group("a", ...range(0, 3), ...range(5, 8)),
      group("c", session(3), session(4), session(9)),
      group("b", session(8)),
    ];
    const shown = withHeld(moved, held, none);
    const a = shown.find((each) => each.group.id === "a");
    expect(a?.group.sessions.map((each) => each.id)).toStrictEqual(
      range(0, 8).map((each) => each.id),
    );
    expect([...(a?.drawn ?? [])].sort()).toStrictEqual(ids([0, 1, 2, 3, 4]));
    expect(shown.find((each) => each.group.id === "c")?.group.sessions).toHaveLength(0);
  });

  it("keeps a session drawn that moves to another group when its own group is gone", () => {
    const held = start();
    const now = orderOf([group("a", ...range(0, 8), session(8), session(9))]);
    const next = folded(held, now, none);
    expect(next.map((each) => each.id)).toStrictEqual(["a"]);
    expect(drawnIn(next, "a")).toStrictEqual(ids([0, 1, 2, 3, 4, 8, 9]));
  });

  it("keeps the place and the drawn mark of an archived session for an Undo", () => {
    const held = start();
    const gone = folded(
      held,
      orderOf([group("a", ...range(1, 8)), group("b", ...range(8, 10))]),
      none,
    );
    expect(drawnIn(gone, "a")).toStrictEqual(ids([0, 1, 2, 3, 4]));
    const back = folded(
      gone,
      orderOf([group("a", ...range(0, 8)), group("b", ...range(8, 10))]),
      none,
    );
    expect(back.find((each) => each.id === "a")?.sessions[0]).toBe(id(0));
    expect(drawnIn(back, "a")).toStrictEqual(ids([0, 1, 2, 3, 4]));
  });

  it("draws each group from the groups it is given, with the records of now", () => {
    const held = start();
    const marked = [
      group("a", ...range(0, 7), session(7, { mark: "failed" })),
      group("b", ...range(8, 10)),
    ];
    const shown = withHeld(marked, held, none);
    const a = shown.find((each) => each.group.id === "a");
    expect(a?.group.sessions.at(-1)?.mark).toBe("failed");
    expect(a?.drawn?.has(id(7))).toBe(false);
    expect(withHeld(marked, null, none)[0]?.drawn).toBeNull();
  });
});

describe("a click on a heading or on the button of one group", () => {
  it("works that group out anew and leaves the others as they are held", () => {
    const groups = [
      group("a", ...range(0, 8)),
      group(
        "b",
        session(8),
        session(9),
        session(10),
        session(11),
        session(12),
        session(13),
        session(14),
      ),
    ];
    const held = entered(groups, new Set(), nobody);
    const now = [
      group("a", ...range(0, 7), session(7, { mark: "unread" })),
      group("b", ...groups[1]!.sessions.slice(0, 6), session(14, { mark: "needs you" })),
    ];
    const next = reworked(now, held, "a", none, nobody);
    expect(drawnIn(next, "a")).toStrictEqual(ids([0, 1, 2, 3, 4, 7]));
    expect(drawnIn(next, "b")).toStrictEqual(drawnIn(held, "b"));
  });
});
