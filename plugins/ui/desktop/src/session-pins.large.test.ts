import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, quit } from "../test/electron.ts";
import { promise, settled } from "../test/layout-window.ts";
import { failing, FirstParty, saying, scriptOn } from "../test/pico.ts";
import { noticeOf, pointerAway, treeOf } from "../test/session-menus.ts";
import { openerOf } from "../test/session-tree.ts";
import { drawn, idle, idOf, input, markOf, openWindow, start } from "../test/session-folding.ts";
import {
  choose,
  pickFromMenu,
  pinnedRows,
  rowOf,
  sections,
  sessionsPinned,
} from "../test/session-pins.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "10 minutes",
})("Pinned sessions, in the desktop window", (it) => {
  it.effect(
    "pins in the order of the pins, which messages do not move, and shows them in both groupings, in two windows, after a restart of the daemon and of the window",
    () =>
      Effect.gen(function* () {
        const ids = Array.from({ length: 5 }, (_, n) => idOf(n));
        const world = yield* start(ids, true);
        const userData = yield* tempDir;
        const first = yield* openWindow(world.home.home, userData);
        const second = yield* openWindow(world.home.home, yield* tempDir);
        const [a, b, c] = [ids[4], ids[1], ids[3]] as [string, string, string];
        for (const session of [a, b, c]) yield* pickFromMenu(first, session, "Pin");
        yield* sessionsPinned(first, [a, b, c]);
        yield* sessionsPinned(second, [a, b, c]);
        yield* world.send(c, saying("a reply that arrives later"));
        yield* world.send(a, saying("another"));
        yield* idle(first, 2500);
        expect(yield* pinnedRows(first)).toStrictEqual([a, b, c]);
        expect((yield* sections(first))[0]?.title).toBe("Pinned");
        expect(
          yield* promise(() => rowOf(first, a).locator('button[aria-label^="Unpin "]').count()),
        ).toBe(1);
        yield* choose(first, "Needs you first");
        yield* pointerAway(first, treeOf(first));
        yield* settled(
          sections(first),
          (all) => all.map(({ title }) => title).includes("Pinned"),
          "30 seconds",
        );
        expect(yield* pinnedRows(first)).toStrictEqual([a, b, c]);
        yield* world.restartDaemon;
        const script = yield* scriptOn(world.home.home);
        yield* idle(first, 1500);
        yield* sessionsPinned(second, [a, b, c]);
        yield* script("pico/pins/pin", { session: b, pinned: false });
        yield* sessionsPinned(second, [a, c]);
        yield* script("pico/pins/pin", { session: b, pinned: true });
        yield* sessionsPinned(first, [a, c, b]);
        yield* quit(first);
        const again = yield* openWindow(world.home.home, userData);
        expect(
          (yield* sections(again))[0]?.title === "Pinned" ||
            (yield* sections(again))[1]?.title === "Pinned",
        ).toBe(true);
        yield* sessionsPinned(again, [a, c, b]);
        yield* quit(again);
        yield* quit(second);
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "moves nothing under the pointer except for the user's own pin or unpin, and takes another device's pin when the pointer leaves",
    () =>
      Effect.gen(function* () {
        const ids = Array.from({ length: 8 }, (_, n) => idOf(n));
        const world = yield* start(ids, true);
        const window = yield* openWindow(world.home.home, yield* tempDir);
        const other = ids[4] as string;
        const mine = ids[2] as string;
        const [top] = yield* drawn(window);
        yield* promise(() => rowOf(window, top ?? "").hover());
        const before = yield* drawn(window);
        yield* world.script("pico/pins/pin", { session: other, pinned: true });
        yield* idle(window, 2000);
        expect(yield* drawn(window)).toStrictEqual(before);
        expect(yield* pinnedRows(window)).toStrictEqual([]);
        yield* pickFromMenu(window, mine, "Pin");
        yield* settled(pinnedRows(window), (rows) => rows.join() === mine, "30 seconds");
        expect((yield* drawn(window)).includes(other)).toBe(true);
        yield* promise(() => rowOf(window, mine).hover());
        yield* promise(() => rowOf(window, mine).locator('button[aria-label^="Unpin "]').click());
        yield* idle(window, 1500);
        expect(yield* pinnedRows(window)).toStrictEqual([]);
        yield* pointerAway(window, treeOf(window));
        yield* sessionsPinned(window, [other]);
        yield* world.script("pico/loop/send", { session: other, id: input(), text: saying("x") });
        yield* idle(window, 1500);
        expect(yield* pinnedRows(window)).toStrictEqual([other]);
        yield* quit(window);
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "keeps Archive on a row under the pointer when another client pins it, and shows Unpin after the leave",
    () =>
      Effect.gen(function* () {
        const ids = Array.from({ length: 6 }, (_, n) => idOf(n));
        const world = yield* start(ids, true);
        const window = yield* openWindow(world.home.home, yield* tempDir);
        const other = ids[3] as string;
        const buttons = (label: string) =>
          promise(() => rowOf(window, other).locator(`button[aria-label^="${label} "]`).count());
        yield* promise(() => rowOf(window, other).hover());
        yield* world.script("pico/pins/pin", { session: other, pinned: true });
        yield* idle(window, 2000);
        expect([yield* buttons("Archive"), yield* buttons("Unpin")]).toStrictEqual([1, 0]);
        yield* pointerAway(window, treeOf(window));
        yield* sessionsPinned(window, [other]);
        expect([yield* buttons("Archive"), yield* buttons("Unpin")]).toStrictEqual([0, 1]);
        yield* quit(window);
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "keeps the focus on the row's own button when Unpin by key leaves a failed session in Needs you",
    () =>
      Effect.gen(function* () {
        const ids = Array.from({ length: 4 }, (_, n) => idOf(n));
        const failed = ids[2] as string;
        const world = yield* start(ids, true);
        yield* world.send(failed, failing("x"));
        const window = yield* openWindow(world.home.home, yield* tempDir);
        yield* settled(markOf(window, failed), (mark) => mark === "failed", "60 seconds");
        yield* pickFromMenu(window, failed, "Pin");
        yield* sessionsPinned(window, [failed]);
        yield* choose(window, "Needs you first");
        yield* pointerAway(window, treeOf(window));
        yield* settled(
          sections(window),
          (all) => all[0]?.title === "Needs you" && all[0].rows.includes(failed),
          "30 seconds",
        );
        const focused = () =>
          promise(() =>
            window.page.evaluate(() => {
              const el = document.activeElement;
              return `${el?.getAttribute("aria-label") ?? ""}|${el?.getAttribute("data-session") ?? ""}`;
            }),
          );
        yield* promise(() => openerOf(treeOf(window), failed).focus());
        yield* promise(() => window.page.keyboard.press("Tab"));
        expect(yield* focused()).toMatch(/^Unpin /);
        yield* promise(() => window.page.keyboard.press("Enter"));
        yield* idle(window, 1500);
        expect(yield* focused()).toBe(`|${failed}`);
        expect(yield* noticeOf(window)).not.toContain("Archived");
        expect((yield* sections(window))[0]?.rows).toContain(failed);
        yield* quit(window);
      }).pipe(Effect.scoped),
    600_000,
  );
});
