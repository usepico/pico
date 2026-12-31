import { expect, layer } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, type Window } from "../test/electron.ts";
import {
  groupsOf,
  historyOf,
  homeWithHistory,
  archiveOf,
  idAt,
  type Seed,
  titlesOf,
} from "../test/history-page-home.ts";
import { standing, watchMarks } from "../test/history-home.ts";
import { mod, press } from "../test/keys-home.ts";
import { panels, promise, settled, spaces } from "../test/layout-window.ts";
import { boxOf, launchWithBox, rowsOf } from "../test/palette-home.ts";
import { FirstParty, startDaemon } from "../test/pico.ts";

// A time in the zone of the machine; the page's clock is set to noon on Thursday 31 December 2026.
const local = (year: number, month: number, day: number, hour = 12, minute = 0) =>
  DateTime.toEpochMillis(
    DateTime.makeZonedUnsafe(
      { year, month, day, hour, minute },
      { timeZone: DateTime.zoneMakeLocal(), adjustForTimeZone: true },
    ),
  );
const now = local(2026, 12, 31, 12);

const examples: ReadonlyArray<Seed> = [
  {
    n: 1,
    title: "Warm the cache at start",
    workspace: "harbor",
    at: now - 12 * 60_000,
    messages: ["start the daemon before the first request"],
  },
  {
    n: 2,
    title: "Review the cache change",
    workspace: "harbor",
    archived: true,
    at: local(2026, 12, 30, 10),
    messages: [
      "Does the new cache drop entries too early?",
      "The cache timer starts at the write.",
      "Is the cache shared by every request?",
    ],
  },
  {
    n: 3,
    title: "Draft release notes",
    workspace: null,
    at: local(2026, 12, 22, 15),
    messages: ["mention that the cache is now shared"],
  },
  {
    n: 4,
    title: "Plan the move",
    workspace: "lantern",
    at: local(2026, 11, 3, 9),
    messages: ["boxes"],
  },
  {
    n: 5,
    title: "Compare map libraries",
    workspace: "harbor",
    archived: true,
    at: local(2025, 8, 5, 9),
    messages: ["tiles"],
  },
];

const launched = (home: string) =>
  Effect.gen(function* () {
    const window = yield* Effect.tap(launchWithBox(home, yield* tempDir), watchMarks);
    const { page } = window;
    yield* promise(async () => {
      await page.clock.install({ time: now });
      await page.clock.resume();
    });
    yield* settled(panels(window), (shown) => shown.length === 1);
    return window;
  });

const openHistory = (window: Window) =>
  Effect.gen(function* () {
    const { page } = window;
    yield* press(window, mod("k"));
    yield* promise(() => boxOf(window).waitFor());
    yield* promise(() => page.keyboard.type("history"));
    yield* settled(rowsOf(window), (shown) =>
      shown.some(({ group, rows }) => group === "Pages" && rows[0]?.selected === true),
    );
    yield* press(window, "Enter");
    yield* promise(() => historyOf(window).waitFor());
    yield* settled(titlesOf(window), (titles) => titles.length > 0);
  });

const searchField = ({ page }: Window) => page.getByRole("searchbox", { name: "Search sessions" });

const search = (window: Window, text: string) =>
  Effect.gen(function* () {
    yield* promise(() => searchField(window).fill(text));
    // The rows change once the message search has answered; the page dims them until then.
    yield* settled(
      promise(() => historyOf(window).locator("[aria-busy=true]").count()),
      (busy) => busy === 0,
      "20 seconds",
    );
  });

// The titles of the rows once they are these: the page learns of a change from a stream a moment after it.
const titlesAre = (
  window: Window,
  expected: ReadonlyArray<string>,
  within: Duration.Input = "10 seconds",
) =>
  settled(
    titlesOf(window),
    (titles) =>
      titles.length === expected.length && titles.every((title, at) => title === expected[at]),
    within,
  );

const press1 = (window: Window, name: string) =>
  promise(() => window.page.getByRole("button", { name, exact: true }).first().click());

const pressed = ({ page }: Window, name: string) =>
  page.getByRole("button", { name, exact: true }).getAttribute("aria-pressed");

const tabTitles = ({ page }: Window) => promise(() => page.locator(".dv-tab").allInnerTexts());

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the History page of the desktop window", (it) => {
  it.effect(
    "opens from the search box with the search field focused and All pressed, and lists every root session in groups of days, with the archived ones marked, the sessions of an archived workspace, and those in no workspace",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithHistory(examples, { archivedWorkspaces: ["lantern"] });
        const window = yield* launched(home.home);
        const { page } = window;
        yield* openHistory(window);
        expect(
          yield* promise(() =>
            page.evaluate(() => document.activeElement?.getAttribute("aria-label")),
          ),
        ).toBe("Search sessions");
        expect(yield* promise(() => pressed(window, "All"))).toBe("true");
        expect(yield* promise(() => pressed(window, "Archived"))).toBe("false");
        expect(yield* groupsOf(window)).toStrictEqual([
          { day: "Today", rows: ["Warm the cache at start harbor 12m"] },
          { day: "Yesterday", rows: ["Review the cache change Archived harbor 1d Unarchive"] },
          { day: "Earlier in December", rows: ["Draft release notes No workspace 1w"] },
          { day: "November", rows: ["Plan the move lantern 8w"] },
          { day: "August 2025", rows: ["Compare map libraries Archived harbor 73w Unarchive"] },
        ]);

        yield* press1(window, "Archived");
        yield* titlesAre(window, ["Review the cache change", "Compare map libraries"]);
        const select = page.getByLabel("Workspace");
        expect(yield* promise(() => select.locator("option").allInnerTexts())).toStrictEqual([
          "All workspaces",
          "harbor",
          "lantern",
          "No workspace",
        ]);
        yield* press1(window, "All");
        yield* promise(() => select.selectOption({ label: "harbor" }));
        yield* titlesAre(window, [
          "Warm the cache at start",
          "Review the cache change",
          "Compare map libraries",
        ]);
        yield* press1(window, "Archived");
        yield* titlesAre(window, ["Review the cache change", "Compare map libraries"]);
        yield* press1(window, "All");
        yield* promise(() => select.selectOption({ label: "No workspace" }));
        yield* titlesAre(window, ["Draft release notes"]);
        yield* promise(() => select.selectOption({ label: "lantern" }));
        yield* titlesAre(window, ["Plan the move"]);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "finds sessions by title and by message, one row each however many messages match, with the word marked in a snippet, in the order of the list, and says when nothing matches",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithHistory(examples, { archivedWorkspaces: ["lantern"] });
        const window = yield* launched(home.home);
        const { page } = window;
        yield* openHistory(window);
        // The messages are indexed a moment after they are written.
        yield* settled(
          Effect.gen(function* () {
            yield* search(window, "cache");
            return yield* titlesOf(window);
          }),
          (titles) => titles.length === 3,
          "30 seconds",
        );
        yield* titlesAre(window, [
          "Warm the cache at start",
          "Review the cache change",
          "Draft release notes",
        ]);
        const rows = historyOf(window).locator("li[data-session]");
        expect(yield* promise(() => rows.nth(0).locator("p").count())).toBe(0);
        expect(yield* promise(() => rows.nth(1).locator("p").innerText())).toContain("cache");
        expect(yield* promise(() => rows.nth(1).locator("p mark").allInnerTexts())).toContain(
          "cache",
        );
        expect(yield* promise(() => rows.nth(2).locator("p mark").allInnerTexts())).toStrictEqual([
          "cache",
        ]);
        yield* press1(window, "Archived");
        yield* titlesAre(window, ["Review the cache change"]);
        yield* search(window, "tide");
        yield* settled(
          promise(() => historyOf(window).innerText()),
          (text) => text.includes("No matching sessions."),
        );
        yield* titlesAre(window, []);
        expect(yield* promise(() => page.getByText("Searching…").count())).toBe(0);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "opens a row in the place of the open conversation and leaves History open, a row found by a message at that message, beside with Mod, and leaves an archived session archived",
    () =>
      Effect.gen(function* () {
        const { home, script, ids } = yield* homeWithHistory(examples, {
          archivedWorkspaces: ["lantern"],
        });
        const window = yield* launched(home.home);
        const { page } = window;
        yield* openHistory(window);
        yield* settled(
          Effect.gen(function* () {
            yield* search(window, "shared");
            return yield* titlesOf(window);
          }),
          (titles) => titles.length === 2,
          "30 seconds",
        );
        const review = ids.get(2) ?? "";
        const notes = ids.get(3) ?? "";
        yield* promise(() =>
          historyOf(window)
            .getByRole("button", { name: "Review the cache change Archived" })
            .click(),
        );
        yield* promise(() => page.locator(`section[aria-label="Session ${review}"]`).waitFor());
        const there = yield* settled(
          standing(window, review, "Is the cache shared by every request?"),
          (now) => now !== null && now.visible,
        );
        expect(there?.everMarked).toBe(true);
        expect(yield* tabTitles(window)).toStrictEqual(["History", "Review the cache change"]);
        expect(yield* promise(() => historyOf(window).count())).toBe(1);
        expect(yield* archiveOf(script, review)).toStrictEqual({ archived: true, runs: 0 });

        yield* promise(() =>
          historyOf(window)
            .getByRole("button", { name: "Draft release notes", exact: false })
            .first()
            .click({ modifiers: [process.platform === "darwin" ? "Meta" : "Control"] }),
        );
        yield* promise(() => page.locator(`section[aria-label="Session ${notes}"]`).waitFor());
        expect(
          yield* promise(() => page.locator(`section[aria-label="Session ${review}"]`).count()),
        ).toBe(1);
        expect(yield* promise(() => historyOf(window).count())).toBe(1);
        expect(yield* spaces(window)).toHaveLength(1);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "unarchives with the mouse, with the keyboard that keeps the focus in the list, and on a touch screen with no hover, starting no run and keeping the row in All and dropping it from Archived",
    () =>
      Effect.gen(function* () {
        const { home, script, ids } = yield* homeWithHistory(
          [
            ...examples,
            {
              n: 6,
              title: "Rename the billing table",
              workspace: "harbor",
              archived: true,
              at: local(2026, 12, 29, 9),
              messages: ["billing"],
            },
            {
              n: 7,
              title: "Try the new icon set",
              workspace: null,
              archived: true,
              at: local(2026, 12, 28, 9),
              messages: ["icons"],
            },
          ],
          { archivedWorkspaces: ["lantern"] },
        );
        const window = yield* launched(home.home);
        const { page } = window;
        yield* openHistory(window);
        const archivedOf = (n: number) => archiveOf(script, ids.get(n) ?? "");
        const runsOf = (n: number) => Effect.map(archivedOf(n), ({ runs }) => runs);

        // The mouse, in All: the row stays, without its mark and button.
        const unarchive = (title: string) =>
          historyOf(window).getByRole("button", { name: `Unarchive ${title}` });
        const row = (title: string) =>
          historyOf(window).locator("li[data-session]").filter({ hasText: title });
        yield* promise(() => row("Review the cache change").hover());
        yield* promise(() => unarchive("Review the cache change").click());
        yield* settled(archivedOf(2), (state) => state.archived === false);
        expect(yield* runsOf(2)).toBe(0);
        yield* settled(
          promise(() => row("Review the cache change").innerText()),
          (text) => !text.includes("Archived") && !text.includes("Unarchive"),
        );
        expect(yield* titlesOf(window)).toContain("Review the cache change");

        // The keyboard, in Archived: Tab to the button, Enter; the focus goes to the next row.
        yield* press1(window, "Archived");
        yield* titlesAre(window, [
          "Rename the billing table",
          "Try the new icon set",
          "Compare map libraries",
        ]);
        yield* promise(() => unarchive("Rename the billing table").focus());
        yield* press(window, "Enter");
        yield* settled(archivedOf(6), (state) => state.archived === false);
        yield* settled(titlesOf(window), (titles) => !titles.includes("Rename the billing table"));
        const focused = () =>
          promise(() =>
            page.evaluate(() => ({
              in: document.activeElement?.closest("[data-history]") !== null,
              text: document.activeElement?.textContent ?? "",
            })),
          );
        expect(yield* focused()).toStrictEqual({
          in: true,
          text: expect.stringContaining("Try the new icon set"),
        });
        expect(yield* runsOf(6)).toBe(0);

        // A touch screen: no hover, so the button is there without the pointer over the row.
        const cdp = yield* promise(() => page.context().newCDPSession(page));
        yield* promise(() =>
          cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 }),
        );
        expect(yield* promise(() => page.evaluate(() => matchMedia("(hover: none)").matches))).toBe(
          true,
        );
        // Every row shows its time, the archived ones beside their button.
        const times = yield* promise(() =>
          historyOf(window)
            .locator("li[data-session]")
            .evaluateAll((rows) =>
              rows.map((row) => {
                const box = row.querySelector("time")?.getBoundingClientRect();
                return box !== undefined && box.width > 0 && box.height > 0;
              }),
            ),
        );
        expect(times.length).toBeGreaterThanOrEqual(2);
        expect(times.every(Boolean)).toBe(true);
        const button = unarchive("Try the new icon set");
        expect(
          yield* promise(() => button.evaluate((each) => getComputedStyle(each).opacity)),
        ).toBe("1");
        const box = yield* promise(() => button.boundingBox());
        yield* promise(() =>
          cdp.send("Input.dispatchTouchEvent", {
            type: "touchStart",
            touchPoints: [
              {
                x: (box?.x ?? 0) + (box?.width ?? 0) / 2,
                y: (box?.y ?? 0) + (box?.height ?? 0) / 2,
              },
            ],
          }),
        );
        yield* promise(() =>
          cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }),
        );
        yield* settled(archivedOf(7), (state) => state.archived === false);
        expect(yield* runsOf(7)).toBe(0);
        yield* titlesAre(window, ["Compare map libraries"]);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "shows a session made, named, archived and deleted elsewhere without a reload, and says while pico is away that it is",
    () =>
      Effect.gen(function* () {
        const { home, daemon, script, ids } = yield* homeWithHistory(examples, {
          archivedWorkspaces: ["lantern"],
        });
        const window = yield* launched(home.home);
        yield* openHistory(window);
        const model = { provider: "anthropic", model: "claude-fable-5" };
        const fresh = idAt(now - 60_000, 99);
        yield* script("pico/loop/create", { id: fresh, cwd: home.dir, model });
        yield* settled(titlesOf(window), (titles) => titles.includes("New session"));
        yield* script("pico/titles/set", { session: fresh, title: "A session made elsewhere" });
        yield* settled(titlesOf(window), (titles) => titles.includes("A session made elsewhere"));
        yield* script("pico/loop/archive", { session: ids.get(1) ?? "", archived: true });
        yield* press1(window, "Archived");
        yield* settled(titlesOf(window), (titles) => titles.includes("Warm the cache at start"));
        yield* script("pico/loop/delete", { session: ids.get(5) ?? "" });
        yield* settled(titlesOf(window), (titles) => !titles.includes("Compare map libraries"));

        yield* daemon.stop;
        yield* settled(
          promise(() => historyOf(window).innerText()),
          (text) => text.includes("pico is not connected."),
          "20 seconds",
        );
        expect(yield* titlesOf(window)).toContain("Warm the cache at start");
        yield* startDaemon(home);
        yield* settled(
          promise(() => historyOf(window).innerText()),
          (text) => !text.includes("pico is not connected."),
          "30 seconds",
        );
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "reaches all 120 sessions whose messages match, one of them with 60 matching messages",
    () =>
      Effect.gen(function* () {
        const many: ReadonlyArray<Seed> = Array.from({ length: 120 }, (_, n) => ({
          n: n + 1,
          title: `Session ${String(n + 1).padStart(3, "0")}`,
          workspace: n % 2 === 0 ? "harbor" : null,
          at: now - (n + 1) * 60_000,
          messages:
            n === 0
              ? Array.from({ length: 60 }, (_, m) => `the cache holds entry ${m}`)
              : [`the cache of session ${n}`],
        }));
        const { home } = yield* homeWithHistory(many);
        const window = yield* launched(home.home);
        yield* openHistory(window);
        yield* promise(() => searchField(window).fill("holds"));
        yield* settled(titlesOf(window), (titles) => titles.length === 1, "30 seconds");
        // The top of the first day's heading, sampled every frame while the words change and the search runs.
        yield* promise(() =>
          window.page.evaluate(() => {
            const sampled: Array<number> = [];
            Object.assign(globalThis, { __tops: sampled, __sampling: true });
            const sample = () => {
              const top = document.querySelector("[data-history] h2")?.getBoundingClientRect().top;
              if (top !== undefined) sampled.push(Math.round(top));
              if ((globalThis as unknown as { __sampling: boolean }).__sampling)
                requestAnimationFrame(sample);
            };
            sample();
          }),
        );
        yield* settled(
          Effect.gen(function* () {
            yield* search(window, "cache");
            return yield* titlesOf(window);
          }),
          (titles) => titles.length === 120,
          "60 seconds",
        );
        const titles = yield* titlesOf(window);
        expect(new Set(titles).size).toBe(120);
        expect(titles[0]).toBe("Session 001");
        expect(titles[119]).toBe("Session 120");
        const tops = yield* promise(() =>
          window.page.evaluate(() => {
            Object.assign(globalThis, { __sampling: false });
            return [...new Set((globalThis as unknown as { __tops: Array<number> }).__tops)];
          }),
        );
        expect(tops).toHaveLength(1);
        // Scrolled to the last row, the bar with the search field and any failure line is still on top.
        const bars = yield* promise(() =>
          window.page.evaluate(() => {
            const bar = document.querySelector("[data-history] [role=search]");
            const scroller = bar?.closest("[data-history]")?.parentElement;
            if (bar === null || bar === undefined || scroller === null || scroller === undefined)
              return null;
            scroller.scrollTop = scroller.scrollHeight;
            return {
              scrolled: scroller.scrollTop > 1000,
              gap: Math.round(
                bar.getBoundingClientRect().top - scroller.getBoundingClientRect().top,
              ),
            };
          }),
        );
        expect(bars).toStrictEqual({ scrolled: true, gap: 0 });
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "opens a row beside with Mod+Enter on its focused button, and in the place of the open conversation with Enter",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithHistory(examples, { archivedWorkspaces: ["lantern"] });
        const window = yield* launched(home.home);
        yield* openHistory(window);
        const open = (title: string) =>
          historyOf(window).getByRole("button", { name: title, exact: false }).first();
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
          historyOf(window).getByRole("button", { name: "Long thread A" }).click(),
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
          historyOf(window).getByRole("button", { name: "Long thread B" }).click(),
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
    "does not overflow at 390 px wide, and names every row, filter and button for a screen reader and reaches each by keyboard",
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
        yield* promise(() =>
          page.waitForFunction(
            () =>
              (document.querySelector("[data-history]")?.getBoundingClientRect().width ?? 999) <=
              390,
          ),
        );
        const overflow = yield* promise(() =>
          page.evaluate(() => {
            const root = document.querySelector("[data-history]");
            const scroller = root?.parentElement;
            return {
              page: document.documentElement.scrollWidth - innerWidth,
              scroller: (scroller?.scrollWidth ?? 0) - (scroller?.clientWidth ?? 0),
            };
          }),
        );
        expect(overflow).toStrictEqual({ page: 0, scroller: 0 });
        const names = yield* promise(() =>
          historyOf(window)
            .locator("button, input, select")
            .evaluateAll((each) =>
              each.map((element) => ({
                tag: element.tagName,
                name: element.getAttribute("aria-label") ?? element.textContent?.trim() ?? "",
              })),
            ),
        );
        expect(names.every(({ name }) => name !== "")).toBe(true);
        expect(names.map(({ name }) => name)).toContain("Unarchive Review the cache change");
        const stops = new Set<string>();
        yield* promise(() => searchField(window).focus());
        for (let step = 0; step < names.length + 2; step++) {
          const here = await_(page);
          stops.add(yield* here);
          yield* promise(() => page.keyboard.press("Tab"));
        }
        for (const { name } of names)
          expect([...stops].some((stop) => stop.includes(name))).toBe(true);
      }).pipe(Effect.scoped),
    300_000,
  );
});

const await_ = (page: Window["page"]) =>
  promise(() =>
    page.evaluate(
      () =>
        document.activeElement?.getAttribute("aria-label") ??
        document.activeElement?.textContent?.trim() ??
        "",
    ),
  );
