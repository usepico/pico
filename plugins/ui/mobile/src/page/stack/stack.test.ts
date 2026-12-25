import { describe, expect, it } from "@effect/vitest";
import type { OpenRequest } from "@usepico/ui-page/front-end";
import { back, opened, restored, type Stack, start } from "@usepico/ui-mobile/stack";

const chat = (session: string) => ({
  feature: "pico/conversation-ui/conversation",
  props: { session },
});
const list = { feature: "pico/workspaces-ui/tree", props: {} };

const asked = (
  tab: { readonly feature: string; readonly props: unknown },
  where: OpenRequest["where"] = "tab",
  caller: string | null = null,
): OpenRequest => ({ ...tab, where, caller });

// Each page above the session list as its id and its session.
const shown = (stack: Stack) =>
  stack.slice(1).map(({ id, tab }) => `${id} ${(tab.props as { session?: string }).session ?? ""}`);

const s1s2 = opened(opened(start, asked(chat("S1")), "a"), asked(chat("S2")), "b");

describe("the stack after a Layout.open", () => {
  it("has the page on top, whether it was asked for as a tab, beside, in the place of the last one alike or in a space", () => {
    expect(
      (["tab", "beside", "reuse", "space"] as const).map((where) =>
        shown(opened(s1s2, asked(chat("S3"), where, "a"), "c")),
      ),
    ).toStrictEqual([
      ["a S1", "b S2", "c S3"],
      ["a S1", "b S2", "c S3"],
      ["a S1", "b S2", "c S3"],
      ["a S1", "b S2", "c S3"],
    ]);
  });

  it("ends at the page that already shows the tab, also when the tab was to replace another", () => {
    expect(shown(opened(s1s2, asked(chat("S1")), "c"))).toStrictEqual(["a S1"]);
    expect(shown(opened(s1s2, asked(chat("S1"), "replace", "b"), "c"))).toStrictEqual(["a S1"]);
    expect(shown(opened(s1s2, asked(list), "c"))).toStrictEqual([]);
  });

  it("has the page in the place of the one that asked for replace, without the pages above that one", () => {
    expect(shown(opened(s1s2, asked(chat("S3"), "replace", "b"), "c"))).toStrictEqual([
      "a S1",
      "c S3",
    ]);
    expect(shown(opened(s1s2, asked(chat("S3"), "replace", "a"), "c"))).toStrictEqual(["c S3"]);
  });

  it("keeps the session list when it asks for replace, and pushes when the page that asks is gone or none", () => {
    expect(shown(opened(start, asked(chat("S1"), "replace", "home"), "c"))).toStrictEqual(["c S1"]);
    for (const caller of ["closed", null])
      expect(shown(opened(s1s2, asked(chat("S3"), "replace", caller), "c"))).toStrictEqual([
        "a S1",
        "b S2",
        "c S3",
      ]);
  });
});

it("goes back one page at a time, and stays on the session list", () => {
  expect(shown(back(s1s2))).toStrictEqual(["a S1"]);
  expect(back(back(back(s1s2)))).toStrictEqual(start);
});

it("comes back from stored tabs as the same pages, each tab once and the session list only at the bottom", () => {
  let made = 0;
  const newId = () => `p${(made += 1)}`;
  expect(shown(restored([chat("S1"), chat("S2")], newId))).toStrictEqual(["p1 S1", "p2 S2"]);
  expect(shown(restored([chat("S1"), list, chat("S2"), chat("S2")], newId))).toStrictEqual([
    "p5 S2",
  ]);
});
