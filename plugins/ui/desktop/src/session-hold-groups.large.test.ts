import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp, quit } from "../test/electron.ts";
import { promise, settled } from "../test/layout-window.ts";
import { asking, FirstParty } from "../test/pico.ts";
import { needsYouFirst } from "../test/row-plugins.ts";
import { pointerAway, treeOf } from "../test/session-menus.ts";
import {
  drawn,
  drawnCount,
  moreOf,
  idle,
  idOf,
  markOf,
  mark,
  openWindow,
  question,
  record,
  rowsLog,
  start,
} from "../test/session-folding.ts";

const headings = (window: Parameters<typeof drawn>[0]) =>
  promise(() =>
    treeOf(window)
      .locator("h2")
      .evaluateAll((all) => all.map((each) => each.textContent ?? "")),
  );

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a group that a plugin makes only while sessions ask, in the desktop window", (it) => {
  it.effect(
    "moves no row while the pointer is on the list, so a click opens the session under the pointer, and the group comes after the pointer leaves",
    () =>
      Effect.gen(function* () {
        const all = Array.from({ length: 5 }, (_, n) => idOf(n));
        const { home, send } = yield* start(all, false, needsYouFirst("needs"));
        const window = yield* openWindow(home.home);
        const before = yield* drawn(window);
        expect(before).toHaveLength(5);
        expect(yield* headings(window)).toStrictEqual(["harbor"]);
        const target = before[3] as string;
        const row = treeOf(window).locator(`li:has(button[data-session="${target}"])`);

        yield* record(window);
        yield* promise(() => row.hover());
        yield* mark(window, "hover");
        const point = yield* promise(async () => {
          const box = await row.boundingBox();
          if (box === null) throw new Error("no row");
          return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        });

        // Ask, answer, ask: the rows and the headings stay as they are drawn.
        for (const round of [0, 1]) {
          yield* send(before[round] as string, asking(question));
          yield* settled(
            markOf(window, before[round] as string),
            (m) => m === "needs you",
            "60 seconds",
          );
          yield* idle(window, 1500);
          expect(yield* headings(window)).toStrictEqual(["harbor"]);
          expect(yield* drawn(window)).toStrictEqual(before);
          yield* send(before[round] as string, "Maple");
          yield* settled(
            markOf(window, before[round] as string),
            (m) => m !== "needs you",
            "60 seconds",
          );
          yield* idle(window, 1000);
          expect(yield* headings(window)).toStrictEqual(["harbor"]);
          expect(yield* drawn(window)).toStrictEqual(before);
        }
        yield* send(before[0] as string, asking(question));
        yield* settled(markOf(window, before[0] as string), (m) => m === "needs you", "60 seconds");
        yield* idle(window, 1500);

        const log = yield* rowsLog(window);
        const held = log
          .slice(log.findIndex((entry) => entry.label === "hover"))
          .flatMap((entry) => (entry.ids === undefined ? [] : [entry]));
        expect([...new Set(held.map(({ ids }) => ids))]).toStrictEqual([before.join(",")]);
        expect(new Set(held.map(({ under }) => under))).toStrictEqual(new Set([target]));

        // A click at the point where the pointer is opens the session that was under it.
        yield* promise(() => window.page.mouse.click(point.x, point.y));
        yield* settled(
          promise(() =>
            treeOf(window).locator(`[title$="${target}"] > button`).getAttribute("aria-current"),
          ),
          (current) => current === "true",
          "30 seconds",
        );

        yield* pointerAway(window, treeOf(window));
        yield* settled(headings(window), (texts) => texts[0] === "Needs you", "30 seconds");
        yield* quit(window);
      }).pipe(Effect.scoped),
    360_000,
  );

  it.effect(
    "draws five rows, not all, when a workspace is archived from its menu and brought back by Undo with the pointer on the list",
    () =>
      Effect.gen(function* () {
        const all = Array.from({ length: 8 }, (_, n) => idOf(n));
        const { home } = yield* start(all, false);
        const window = yield* openWindow(home.home);
        yield* drawnCount(window, 5);
        const { page } = window;
        const tree = treeOf(window);
        yield* promise(async () => {
          await tree.locator("h2 button").first().click({ button: "right" });
          await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
        });
        yield* drawnCount(window, 0);
        // The Undo button has the focus, and the pointer goes back on the list while the workspace is gone.
        yield* promise(async () => {
          const box = await tree.boundingBox();
          if (box === null) throw new Error("no list");
          await page.mouse.move(box.x + box.width / 2, box.y + 40);
        });
        yield* idle(window, 500);
        yield* promise(() => tree.getByRole("button", { name: "Undo" }).press("Enter"));
        yield* drawnCount(window, 5);
        yield* idle(window, 1500);
        expect(yield* drawn(window)).toHaveLength(5);
        expect(yield* moreOf(window)).toBe("Show 3 more");
        yield* quit(window);
      }).pipe(Effect.scoped),
    360_000,
  );
});
