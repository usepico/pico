// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { noWorkspace } from "@usepico/ui/client";
import { settled, titled, treeOf } from "../test/tree.ts";
import {
  dom,
  idle,
  s1,
  s2,
  shop,
  shows,
  tree,
  typed,
  withMessage,
  demo,
  site,
} from "../test/drafts.ts";

const own = "Title 1";

describe("a draft of no workspace in the session tree", () => {
  it.effect(
    "is a row under No workspace while it holds something, moves to the workspace the user switches it to, and goes back",
    () =>
      Effect.gen(function* () {
        const { element, drafts } = yield* tree;
        yield* drafts.begin(s2, noWorkspace);
        yield* drafts.update(s2, typed("first draft"));
        yield* shows(element, [["No workspace", "first draft Draft"], ["demo", own], ["site"]]);
        yield* drafts.update(s2, (draft) => ({
          ...draft,
          start: { workspace: site.id, model: null },
        }));
        yield* shows(element, [
          ["demo", own],
          ["site", "first draft Draft"],
        ]);
        yield* drafts.update(s2, (draft) => ({
          ...draft,
          start: { workspace: noWorkspace, model: null },
        }));
        yield* shows(element, [["No workspace", "first draft Draft"], ["demo", own], ["site"]]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stays under No workspace while the lists do not have the workspace the user made for it, and moves there once they do",
    () =>
      Effect.gen(function* () {
        const { element, drafts, set } = yield* tree;
        yield* drafts.begin(s2, noWorkspace);
        yield* drafts.update(s2, typed("first draft"));
        yield* shows(element, [["No workspace", "first draft Draft"], ["demo", own], ["site"]]);
        const seen = new Set<string>();
        const observer = new dom.MutationObserver(() => {
          seen.add(JSON.stringify(treeOf(element).map(([heading]) => heading)));
        });
        observer.observe(element as never, { subtree: true, childList: true, characterData: true });
        yield* drafts.update(s2, (draft) => ({
          ...draft,
          start: { workspace: shop.id, model: null },
        }));
        yield* idle;
        expect(treeOf(element)[0]).toStrictEqual(["No workspace", "first draft Draft"]);
        yield* set.workspaces([demo, site, shop]);
        yield* shows(element, [["demo", own], ["site"], ["shop", "first draft Draft"]]);
        observer.disconnect();
        for (const headings of seen) expect(headings).not.toContain("Archived or missing");
      }).pipe(Effect.scoped),
  );

  // Every order that keeps the order within each of the lists.
  const interleaved = <A>(
    lists: ReadonlyArray<ReadonlyArray<A>>,
  ): ReadonlyArray<ReadonlyArray<A>> =>
    lists.every((list) => list.length === 0)
      ? [[]]
      : lists.flatMap(([first, ...rest], at) =>
          first === undefined
            ? []
            : interleaved(lists.with(at, rest)).map((order) => [first, ...order]),
        );

  it.effect(
    "is one row all the way of its first message, in every order of what pico and the device tell of it, until the tree has confirmed the session in No workspace",
    () =>
      Effect.gen(function* () {
        const orders = interleaved([
          ["created", "named"],
          ["started", "sent"],
        ]);
        expect(orders).toHaveLength(6);
        for (const order of orders) {
          yield* Effect.gen(function* () {
            const window = yield* tree;
            const { element, drafts, set } = window;
            yield* drafts.begin(s2, noWorkspace);
            yield* drafts.update(s2, typed("hello\nto you"));
            yield* shows(element, [["No workspace", "hello Draft"], ["demo", own], ["site"]]);
            const seen: Array<ReturnType<typeof treeOf>> = [];
            const observer = new dom.MutationObserver(() => {
              seen.push(treeOf(element));
            });
            observer.observe(element as never, {
              subtree: true,
              childList: true,
              characterData: true,
            });
            yield* drafts.update(s2, withMessage("Sending"));
            const turns = settled(() => false, 40);
            yield* turns;
            const change = {
              created: set.titles([titled(s1), { session: s2, title: null }]),
              named: set.titles([titled(s1), { session: s2, title: "hello" }]),
              started: drafts.update(s2, (draft) => ({ ...draft, start: null })),
              sent: drafts.update(s2, (draft) => ({ ...draft, messages: [] })),
            };
            for (const each of order) {
              yield* change[each as keyof typeof change];
              yield* turns;
            }
            yield* TestClock.adjust("1200 millis");
            yield* turns;
            observer.disconnect();
            expect(treeOf(element)).toStrictEqual([
              ["No workspace", "hello"],
              ["demo", own],
              ["site"],
            ]);
            for (const groups of seen) {
              const headings = groups.flatMap((group) =>
                typeof group === "string"
                  ? []
                  : group.slice(1).flatMap((row) => (row === own ? [] : [String(group[0])])),
              );
              expect({ order, headings }).toStrictEqual({ order, headings: ["No workspace"] });
            }
          }).pipe(Effect.scoped);
        }
      }),
    30_000,
  );
});
