// Finds the Panels and the session tree of the desktop window, and opens a session in a Panel, the way
// a person does. It imports no test runner, so scripts use it too.
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import type { Locator } from "playwright";
import type { Window } from "./electron.ts";

export const promise = <A>(run: () => Promise<A>) => Effect.promise(run);

// Reads until check holds, every 50 ms for up to five seconds; dockview applies a click on a tab a
// moment after it.
export const settled = <A>(
  read: Effect.Effect<A>,
  check: (value: A) => boolean,
  within: Duration.Input = "5 seconds",
) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: check }),
    Effect.timeoutOrElse({
      duration: within,
      orElse: () => Effect.flatMap(read, (last) => Effect.die(`still ${JSON.stringify(last)}`)),
    }),
  );

export const panelGroup = ".dv-groupview:not(.dv-edge-group)";
const panelsOf = ({ page }: Window) => page.locator(`.pico-space-dock:not([hidden]) ${panelGroup}`);

// The Panel of the Space on screen, for a window that has one. With several it matches each of them, so
// an action on it fails instead of acting on one: use panelWith or emptyPanel from panel-with.ts.
export const onlyPanel = panelsOf;

// The tab with this title among the Panels of the Space on screen. Two such tabs make an action on it fail:
// find the tab through panelWith(window, otherTab) then.
export const tabIn = (window: Window, title: string) =>
  panelsOf(window).getByRole("tab", { name: title, exact: true });

// Each Panel of the current Space as the titles of its tabs, the active one marked.
export const panels = (window: Window) =>
  promise(() =>
    panelsOf(window).evaluateAll((groups) =>
      groups.map((group) =>
        [...group.querySelectorAll(".dv-tab")].map(
          (tab) =>
            `${tab.getAttribute("aria-label")}${tab.classList.contains("dv-active-tab") ? " *" : ""}`,
        ),
      ),
    ),
  );

// The row of a session in the session tree, whose tooltip ends with the session's id.
export const sessionRow = ({ page }: Window, session: string) =>
  page
    .getByRole("navigation", { name: "Sessions" })
    .locator(`[data-testid="workspaces-ui/session-opener"][data-session="${session}"]`);

// A row of what the + of a Panel offers: of the New tab box, or of the dropdown while palette-ui is off. The
// box adds "Go to open tab" to the name of a row whose tab is open. Pass "command" for an entry that an open
// tab with the same title would otherwise match too, such as "New session".
export const chosen = ({ page }: Window, entry: string, rows: "any" | "command" = "any") =>
  page
    .getByRole("option", {
      name: new RegExp(
        `^${entry.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}\\s*${rows === "any" ? "(Go to open tab)?" : ""}$`,
        "u",
      ),
    })
    .or(page.getByRole("menuitem", { name: entry, exact: true }));

// Opens an entry of the + of a Panel, the only one of the Space by default. The tab of a row of the box
// opens a moment after the box has closed, so this waits until the Panel has one more.
export const openFromMenu = (
  window: Window,
  entry: string,
  rows?: "any" | "command",
  group: Locator = onlyPanel(window),
) =>
  promise(async () => {
    const panel = await group.elementHandle();
    if (panel === null) throw new Error("the Panel is not on screen");
    const tabCount = () => panel.evaluate((each) => each.querySelectorAll(".dv-tab").length);
    const before = await tabCount();
    await group.getByRole("button", { name: "Open a tab" }).click();
    await chosen(window, entry, rows).click();
    for (let tries = 0; tries < 100 && (await tabCount()) <= before; tries++)
      await window.page.waitForTimeout(50);
  });

// Opens the session tree as a tab of a Panel, and the session with a click in it. The Panel is the one that
// holds the tree already, or the only one of the Space.
export const openFromTree = (window: Window, session: string) =>
  Effect.andThen(
    promise(async () => {
      const holder = panelsOf(window).filter({
        has: window.page.getByRole("tab", { name: "Sessions", exact: true }),
      });
      return (await holder.count()) > 0 ? holder : onlyPanel(window);
    }),
    (group) =>
      Effect.andThen(
        openFromMenu(window, "Sessions", undefined, group),
        promise(() => sessionRow(window, session).click()),
      ),
  );
