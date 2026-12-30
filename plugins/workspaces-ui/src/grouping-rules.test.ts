import { describe, expect, it } from "@effect/vitest";
import { SessionId } from "@usepico/transcript/api";
import { closedRows } from "./fold.ts";
import { byStatus, type Group, type Listed } from "./groups.ts";
import { folded, type Held, orderOf } from "./hold.ts";

const id = (n: number) =>
  SessionId.make(`01KDVDNA006WS0A7AS7VS1T4T${"0123456789ABCDEFGHJKMNPQRS"[n]}`);
const record = (n: number, extra: Partial<Listed> = {}): Listed => ({
  id: id(n),
  title: `Title ${n}`,
  created: 1,
  lastMessage: 100 - n,
  mark: null,
  workspace: null,
  draft: false,
  ...extra,
});
const group = (key: string, ...sessions: ReadonlyArray<Listed>): Group => ({
  id: key,
  title: key,
  sessions,
});
const shape = (groups: ReadonlyArray<Group>) =>
  groups.map(({ id: key, sessions }) => [key, ...sessions.map(({ id: each }) => each.at(-1))]);

describe("byStatus", () => {
  it("puts a session that asks or failed in Needs you, newest first across workspaces, and the rest in Recent with the drafts first", () => {
    const out = byStatus([
      group(
        "w1",
        record(0, { mark: "unread" }),
        record(1, { mark: "needs you", lastMessage: 10 }),
        record(2, { lastMessage: 50 }),
      ),
      group(
        "w2",
        record(3, { draft: true, lastMessage: 1 }),
        record(4, { mark: "failed", lastMessage: 20 }),
        record(5, { mark: "running", lastMessage: 5 }),
        record(6, { draft: true, lastMessage: 2 }),
      ),
    ]);
    expect(shape(out)).toStrictEqual([
      ["pico/workspaces-ui/needs-you", "4", "1"],
      ["pico/workspaces-ui/recent", "6", "3", "0", "2", "5"],
    ]);
  });

  it("leaves out a group with no session", () => {
    expect(shape(byStatus([group("w1", record(0))]))).toStrictEqual([
      ["pico/workspaces-ui/recent", "0"],
    ]);
    expect(byStatus([group("w1")])).toStrictEqual([]);
  });
});

describe("the rows a group draws", () => {
  const many = Array.from({ length: 12 }, (_, n) => record(n));
  const seen = { current: null, focus: null };
  it("draws nine in Recent and five elsewhere, and a marked row, a draft and the current one beyond them", () => {
    expect(closedRows("pico/workspaces-ui/recent", many, seen)).toHaveLength(9);
    expect(closedRows("w1", many, seen)).toHaveLength(5);
    const extra = [...many.slice(0, 11), record(11, { mark: "unread" })];
    expect(closedRows("pico/workspaces-ui/recent", extra, seen)).toHaveLength(10);
    expect(
      closedRows("pico/workspaces-ui/recent", many, { ...seen, current: id(11) }),
    ).toHaveLength(10);
  });
});

describe("a hold of another grouping", () => {
  it("holds nothing: every session is drawn as the new groups give it", () => {
    const held: Held = {
      grouping: "workspace",
      groups: [{ id: "w1", title: "w1", sessions: [id(0), id(1)], drawn: [id(0)], more: true }],
    };
    const now = orderOf({
      grouping: "needs-you",
      groups: [
        group("pico/workspaces-ui/needs-you", record(1, { mark: "needs you" })),
        group("pico/workspaces-ui/recent", record(0)),
      ],
    });
    const out = folded(held, now, new Set());
    expect(out.grouping).toBe("needs-you");
    expect(out.groups.map(({ id: key, drawn }) => [key, drawn])).toStrictEqual([
      ["pico/workspaces-ui/needs-you", [id(1)]],
      ["pico/workspaces-ui/recent", [id(0)]],
    ]);
  });

  it("holds a group of the same grouping as before: a session keeps its group", () => {
    const held: Held = {
      grouping: "needs-you",
      groups: [
        {
          id: "pico/workspaces-ui/recent",
          title: "Recent",
          sessions: [id(0), id(1)],
          drawn: [id(0), id(1)],
          more: false,
        },
      ],
    };
    const now = orderOf({
      grouping: "needs-you",
      groups: [
        group("pico/workspaces-ui/needs-you", record(1, { mark: "needs you" })),
        group("pico/workspaces-ui/recent", record(0)),
      ],
    });
    const out = folded(held, now, new Set());
    expect(out.groups.map(({ id: key, sessions }) => [key, sessions])).toStrictEqual([
      ["pico/workspaces-ui/recent", [id(0), id(1)]],
    ]);
  });
});
