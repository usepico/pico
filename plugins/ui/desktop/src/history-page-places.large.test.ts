import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp } from "../test/electron.ts";
import {
  archiveOf,
  historyOf,
  homeWithHistory,
  titlesOf,
  type Seed,
} from "../test/history-page-home.ts";
import { standing } from "../test/history-home.ts";
import { mod, press } from "../test/keys-home.ts";
import { panels, promise, settled } from "../test/layout-window.ts";
import {
  examples,
  launched,
  now,
  openHistory,
  search,
  tabTitles,
} from "../test/history-page-window.ts";
import { FirstParty } from "../test/pico.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the History page of the desktop window", (it) => {
  it.effect(
    "opens a row beside with Mod+Enter on its focused button, and in the place of the open conversation with Enter",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithHistory(examples, { archivedWorkspaces: ["lantern"] });
        const window = yield* launched(home.home);
        yield* openHistory(window);
        const open = (title: string) =>
          historyOf(window).getByTestId("history-ui/open").filter({ hasText: title });
        yield* promise(() => open("Plan the move").focus());
        yield* press(window, mod("Enter"));
        yield* settled(panels(window), (shown) => shown.length === 2);
        yield* settled(tabTitles(window), (titles) => titles.includes("Plan the move"));
        yield* promise(() => open("Draft release notes").focus());
        yield* press(window, "Enter");
        yield* settled(tabTitles(window), (titles) => titles.includes("Draft release notes"));
        expect(yield* tabTitles(window)).toStrictEqual(["History", "Draft release notes"]);
        expect(yield* panels(window)).toHaveLength(2);
        expect(yield* promise(() => historyOf(window).count())).toBe(1);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "opens a row found by an old message of a long conversation at that message, which a plain open leaves out of view",
    () =>
      Effect.gen(function* () {
        const thread = (n: number, title: string): Seed => ({
          n,
          title,
          workspace: null,
          at: now - n * 3_600_000,
          messages: Array.from({ length: 60 }, (_, m) =>
            m === 2
              ? "the needle sits in this old message"
              : `filler message number ${m} of the thread`,
          ),
        });
        const { home, ids } = yield* homeWithHistory([
          thread(8, "Long thread A"),
          thread(9, "Long thread B"),
        ]);
        const window = yield* launched(home.home);
        const { page } = window;
        yield* openHistory(window);
        const a = ids.get(8) ?? "";
        const b = ids.get(9) ?? "";
        yield* promise(() =>
          historyOf(window)
            .getByTestId("history-ui/open")
            .filter({ hasText: "Long thread A" })
            .click(),
        );
        yield* promise(() => page.locator(`section[aria-label="Session ${a}"]`).waitFor());
        yield* settled(
          standing(window, a, "filler message number 59"),
          (now) => now !== null && now.visible,
        );
        const plain = yield* standing(window, a, "the needle sits");
        expect(plain === null || !plain.visible).toBe(true);

        yield* settled(
          Effect.gen(function* () {
            yield* search(window, "needle");
            return yield* titlesOf(window);
          }),
          (titles) => titles.length === 2,
          "30 seconds",
        );
        yield* promise(() =>
          historyOf(window)
            .getByTestId("history-ui/open")
            .filter({ hasText: "Long thread B" })
            .click(),
        );
        yield* promise(() => page.locator(`section[aria-label="Session ${b}"]`).waitFor());
        const found = yield* settled(
          standing(window, b, "the needle sits"),
          (now) => now !== null && now.visible,
        );
        expect(found?.visible).toBe(true);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "shows the time of every row at 390 px on a touch screen with no hover, the archived rows beside their button, without overflow",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithHistory(examples, { archivedWorkspaces: ["lantern"] });
        const window = yield* launched(home.home);
        const { page } = window;
        yield* openHistory(window);
        yield* promise(() =>
          window.app.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows()[0]?.setContentSize(390, 800),
          ),
        );
        yield* promise(() => page.waitForFunction(() => innerWidth === 390));
        const cdp = yield* promise(() => page.context().newCDPSession(page));
        yield* promise(() =>
          cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 }),
        );
        expect(yield* promise(() => page.evaluate(() => matchMedia("(hover: none)").matches))).toBe(
          true,
        );
        const rows = yield* settled(
          promise(() =>
            historyOf(window)
              .locator("li[data-session]")
              .evaluateAll((all) =>
                all.map((row) => {
                  const time = row.querySelector("time")?.getBoundingClientRect();
                  const button = row
                    .querySelector("button[aria-label^=Unarchive]")
                    ?.getBoundingClientRect();
                  const box = row.getBoundingClientRect();
                  return {
                    narrow: box.width <= 390,
                    shown: time !== undefined && time.width > 0,
                    inside:
                      time !== undefined &&
                      time.right <= box.right &&
                      (button?.right ?? 0) <= box.right,
                    beside:
                      button === undefined || (time !== undefined && time.right <= button.left),
                  };
                }),
              ),
          ),
          (found) => found.length === 5 && found.every(({ narrow }) => narrow),
        );
        expect(
          rows.map(({ narrow, shown, inside, beside }) => ({ narrow, shown, inside, beside })),
        ).toStrictEqual(Array(5).fill({ narrow: true, shown: true, inside: true, beside: true }));
        const overflow = yield* promise(() =>
          page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
        );
        expect(overflow).toBe(0);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "opens an archived row with the archived notice, leaves the session archived, and Unarchive in the notice updates the History row",
    () =>
      Effect.gen(function* () {
        const { home, script, ids } = yield* homeWithHistory(examples, {
          archivedWorkspaces: ["lantern"],
        });
        const window = yield* launched(home.home);
        const { page } = window;
        yield* openHistory(window);
        const review = ids.get(2) ?? "";
        const notice = page.locator(
          `section[aria-label="Session ${review}"] section[aria-label='Archived session']`,
        );
        yield* promise(() =>
          historyOf(window)
            .getByTestId("history-ui/open")
            .and(
              historyOf(window).getByRole("button", { name: "Review the cache change Archived" }),
            )
            .click(),
        );
        yield* promise(() => notice.waitFor());
        expect(yield* promise(() => notice.innerText())).toContain(
          "Archived. Sending a message unarchives it.",
        );
        expect(yield* archiveOf(script, review)).toStrictEqual({ archived: true, runs: 0 });
        yield* settled(tabTitles(window), (titles) => titles.includes("Review the cache change"));
        expect(yield* tabTitles(window)).toStrictEqual(["History", "Review the cache change"]);

        yield* promise(() => notice.getByRole("button", { name: "Unarchive" }).click());
        yield* promise(() => notice.waitFor({ state: "hidden" }));
        yield* promise(() => page.getByRole("tab", { name: "History" }).click());
        yield* settled(
          promise(() =>
            historyOf(window)
              .getByTestId("history-ui/open")
              .and(
                historyOf(window).getByRole("button", {
                  name: "Review the cache change",
                  exact: true,
                }),
              )
              .count(),
          ),
          (count) => count === 1,
        );
        const row = historyOf(window).locator(`li[data-session="${review}"]`);
        expect(yield* promise(() => row.innerText())).not.toContain("Archived");
        expect(yield* promise(() => row.getByRole("button", { name: /^Unarchive/u }).count())).toBe(
          0,
        );
        expect(yield* archiveOf(script, review)).toStrictEqual({ archived: false, runs: 0 });
      }).pipe(Effect.scoped),
    300_000,
  );
});
