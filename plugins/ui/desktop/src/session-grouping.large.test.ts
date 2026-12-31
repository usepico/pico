import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, quit, type Window } from "../test/electron.ts";
import { promise, settled } from "../test/layout-window.ts";
import { asking, FirstParty } from "../test/pico.ts";
import { pointerAway, treeOf } from "../test/session-menus.ts";
import {
  drawn,
  drawnCount,
  idOf,
  idle,
  markOf,
  mark,
  openWindow,
  question,
  record,
  rowsLog,
  start,
} from "../test/session-folding.ts";

const headings = (window: Window) =>
  promise(() =>
    treeOf(window)
      .locator("h2 button")
      .evaluateAll((all) =>
        all.map((button) => {
          const copy = button.cloneNode(true) as Element;
          copy.querySelectorAll("[aria-hidden]").forEach((each) => each.remove());
          return copy.textContent ?? "";
        }),
      ),
  );

const choose = (window: Window, label: string, how: "mouse" | "keyboard") =>
  promise(async () => {
    const button = treeOf(window).getByRole("button", { name: "Group sessions" });
    if (how === "mouse") await button.click();
    else {
      await button.focus();
      await window.page.keyboard.press("Enter");
      await window.page.getByRole("menu").waitFor();
      const item = window.page.getByRole("menuitemradio", { name: label, exact: true });
      for (let tries = 0; tries < 4; tries++) {
        const on = await window.page.evaluate(
          () =>
            document.activeElement?.textContent ??
            document.querySelector("[data-highlighted]")?.textContent,
        );
        if (on === label) break;
        await window.page.keyboard.press("ArrowDown");
      }
      await item.waitFor();
      await window.page.keyboard.press("Enter");
      return;
    }
    await window.page.getByRole("menuitemradio", { name: label, exact: true }).click();
  });

const hoverRow = (window: Window, session: string) =>
  promise(() => treeOf(window).locator(`li:has(button[data-session="${session}"])`).hover());

const ids = Array.from({ length: 12 }, (_, n) => idOf(n));

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "10 minutes",
})("the grouping of the session list, in the desktop window", (it) => {
  it.effect(
    "keeps the choice over a restart, and holds every row while the pointer is on the list, but for the choice itself",
    () =>
      Effect.gen(function* () {
        const userData = yield* tempDir;
        const { home, send, restartDaemon } = yield* start(ids, true);
        let window = yield* openWindow(home.home, userData);
        yield* drawnCount(window, 5);
        expect(yield* headings(window)).toStrictEqual(["harbor"]);

        // A session asks, the pointer rests on a row, and the choice is made by keys only: Needs you is there
        // at once, and the focus returns to the button.
        const asker = ids[4] as string;
        yield* send(asker, asking(question));
        yield* settled(markOf(window, asker), (m) => m === "needs you", "60 seconds");
        yield* hoverRow(window, ids[2] as string);
        yield* choose(window, "Needs you first", "keyboard");
        yield* settled(
          headings(window),
          (texts) => texts[0] === "Needs you, 1 session",
          "10 seconds",
        );
        expect(yield* headings(window)).toStrictEqual([
          "Needs you, 1 session",
          "Recent, 11 sessions",
        ]);
        expect((yield* drawn(window))[0]).toBe(asker);
        const focused = yield* promise(() =>
          window.page.evaluate(() => document.activeElement?.getAttribute("aria-label")),
        );
        expect(focused).toBe("Group sessions");

        // Another session starts to ask while the pointer rests: its mark shows in place and nothing moves.
        const before = yield* drawn(window);
        const later = ids[6] as string;
        yield* record(window);
        yield* hoverRow(window, ids[2] as string);
        yield* mark(window, "hover");
        yield* send(later, asking(question));
        yield* settled(markOf(window, later), (m) => m === "needs you", "60 seconds");
        yield* idle(window, 1500);
        expect(yield* headings(window)).toStrictEqual([
          "Needs you, 1 session",
          "Recent, 11 sessions",
        ]);
        expect(yield* drawn(window)).toStrictEqual(before);
        const log = yield* rowsLog(window);
        const held = log.slice(log.findIndex((entry) => entry.label === "hover"));
        expect(
          new Set(held.flatMap((entry) => (entry.ids === undefined ? [] : [entry.under]))),
        ).toStrictEqual(new Set([ids[2]]));
        yield* pointerAway(window, treeOf(window));
        yield* settled(
          headings(window),
          (texts) => texts[0] === "Needs you, 2 sessions",
          "30 seconds",
        );
        expect(new Set((yield* drawn(window)).slice(0, 2))).toStrictEqual(new Set([asker, later]));

        // Answered with the pointer on the list, it stays until the pointer leaves.
        yield* hoverRow(window, ids[1] as string);
        yield* send(asker, "Maple");
        yield* settled(markOf(window, asker), (m) => m !== "needs you", "60 seconds");
        yield* idle(window, 1500);
        expect((yield* headings(window))[0]).toBe("Needs you, 2 sessions");

        // Back to the grouping by workspace with the pointer on the list, by keys: the heading comes at once.
        yield* choose(window, "Group by workspace", "keyboard");
        yield* settled(headings(window), (texts) => texts[0] === "harbor", "10 seconds");
        yield* send(later, "Maple");
        yield* settled(markOf(window, later), (m) => m !== "needs you", "60 seconds");
        yield* idle(window, 1000);
        expect(yield* headings(window)).toStrictEqual(["harbor"]);
        yield* pointerAway(window, treeOf(window));
        yield* choose(window, "Needs you first", "mouse");
        yield* settled(
          headings(window),
          (texts) => texts[0]?.startsWith("Recent") === true,
          "30 seconds",
        );
        expect(yield* headings(window)).toStrictEqual(["Recent, 12 sessions"]);

        // The choice is kept over a restart of the window and of pico.
        yield* quit(window);
        yield* restartDaemon;
        window = yield* openWindow(home.home, userData);
        expect(yield* headings(window)).toStrictEqual(["Recent, 12 sessions"]);
        yield* choose(window, "Group by workspace", "mouse");
        yield* settled(headings(window), (texts) => texts[0] === "harbor", "10 seconds");
        yield* quit(window);
      }).pipe(Effect.scoped),
    600_000,
  );
});
