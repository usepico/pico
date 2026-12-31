import * as DateTime from "effect/DateTime";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";
import type { Window } from "./electron.ts";
import { historyOf, type Seed, titlesOf } from "./history-page-home.ts";
import { watchMarks } from "./history-home.ts";
import { mod, press } from "./keys-home.ts";
import { panels, promise, settled } from "./layout-window.ts";
import { boxOf, launchWithBox, rowsOf } from "./palette-home.ts";

// A time in the zone of the machine; the page's clock is set to noon on Thursday 31 December 2026.
export const local = (year: number, month: number, day: number, hour = 12, minute = 0) =>
  DateTime.toEpochMillis(
    DateTime.makeZonedUnsafe(
      { year, month, day, hour, minute },
      { timeZone: DateTime.zoneMakeLocal(), adjustForTimeZone: true },
    ),
  );
export const now = local(2026, 12, 31, 12);

export const examples: ReadonlyArray<Seed> = [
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

export const launched = (home: string) =>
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

export const openHistory = (window: Window) =>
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

export const searchField = ({ page }: Window) =>
  page.getByRole("searchbox", { name: "Search sessions" });

export const search = (window: Window, text: string) =>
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
export const titlesAre = (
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

export const press1 = (window: Window, name: string) =>
  promise(() => window.page.getByRole("button", { name, exact: true }).first().click());

export const pressed = ({ page }: Window, name: string) =>
  page.getByRole("button", { name, exact: true }).getAttribute("aria-pressed");

export const tabTitles = ({ page }: Window) =>
  promise(() => page.locator(".dv-tab").allInnerTexts());
