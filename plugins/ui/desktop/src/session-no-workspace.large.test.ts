import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, quit } from "../test/electron.ts";
import { promise, settled } from "../test/layout-window.ts";
import {
  attic,
  cache,
  drawnFrames,
  homeWithMany,
  homeWithNoWorkspace,
  openedOn,
  settledGroups,
  tide,
} from "../test/no-workspace.ts";
import { historyOf } from "../test/history-page-home.ts";
import { newButton, newPage, rowsOf as groupsOf } from "../test/new-session.ts";
import { boxOf, rowsOf } from "../test/palette-home.ts";
import { asking, FirstParty, replyTo } from "../test/pico.ts";
import { idle, question } from "../test/session-folding.ts";
import { pointerAway, treeOf } from "../test/session-menus.ts";
import { choose, pickFromMenu, sections, sessionsPinned } from "../test/session-pins.ts";

const harborSessions = [
  "01KDVDNA006WS0A7AS7VS1T4S1",
  "01KDVDNA006WS0A7AS7VS1T4S2",
  "01KDVDNA006WS0A7AS7VS1T4S3",
];

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "10 minutes",
})("sessions in no workspace, in the desktop window", (it) => {
  it.effect(
    "list under No workspace above harbor, move to Pinned, leave and return with Archive and Undo, take a message, and show in Needs you first with no group of their own",
    () =>
      Effect.gen(function* () {
        const { home, send } = yield* homeWithNoWorkspace;
        const window = yield* openedOn(home.home);
        yield* settledGroups(window, ["No workspace", "harbor"]);
        const first = yield* sections(window);
        expect(first[0]?.rows).toStrictEqual([tide[0], cache[0]]);
        expect(first[1]?.rows.toSorted()).toStrictEqual(harborSessions);
        expect(first.flatMap(({ rows }) => rows)).not.toContain(attic[0]);

        yield* pickFromMenu(window, cache[0], "Pin");
        yield* sessionsPinned(window, [cache[0]]);
        yield* settledGroups(window, ["Pinned", "No workspace", "harbor"]);
        yield* pickFromMenu(window, cache[0], "Unpin");
        yield* settledGroups(window, ["No workspace", "harbor"]);

        yield* pickFromMenu(window, cache[0], "Archive");
        yield* settled(
          sections(window),
          (now) => !now.flatMap(({ rows }) => rows).includes(cache[0]),
        );
        yield* promise(() => window.page.getByRole("button", { name: "Undo" }).click());
        yield* settled(
          sections(window),
          (now) => now[0]?.rows.join() === [tide[0], cache[0]].join(),
        );

        yield* promise(() => window.page.getByText(cache[1], { exact: true }).first().click());
        const field = window.page
          .locator(`section[aria-label="Session ${cache[0]}"]`)
          .getByRole("textbox", { name: "Message" });
        yield* promise(() => field.waitFor());
        yield* promise(() => field.fill("hello from no workspace"));
        yield* promise(() => window.page.keyboard.press("Enter"));
        yield* promise(() =>
          window.page
            .locator(`section[aria-label="Session ${cache[0]}"]`)
            .getByText(replyTo("hello from no workspace"))
            .waitFor(),
        );
        yield* pointerAway(window, treeOf(window));
        yield* settled(
          sections(window),
          (now) => now[0]?.rows.join() === [cache[0], tide[0]].join(),
          "30 seconds",
        );

        yield* choose(window, "Needs you first");
        yield* pointerAway(window, treeOf(window));
        yield* settledGroups(window, ["Recent"]);
        yield* send(cache[0], asking(question));
        yield* settledGroups(window, ["Needs you", "Recent"]);
        const needing = yield* sections(window);
        expect(needing[0]?.rows).toStrictEqual([cache[0]]);
        expect(needing.map(({ title }) => title)).not.toContain("No workspace");
        yield* quit(window);
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "are in the search box with No workspace beside them, and are not drawn under it for a session of harbor while it is archived and comes back, nor for a child or a new session of harbor",
    () =>
      Effect.gen(function* () {
        const { home, script, workspace } = yield* homeWithNoWorkspace;
        const window = yield* openedOn(home.home, true);
        yield* settledGroups(window, ["No workspace", "harbor"]);

        yield* promise(() => window.page.keyboard.press("ControlOrMeta+k"));
        yield* promise(() => boxOf(window).waitFor());
        yield* promise(() => window.page.keyboard.type("cache"));
        const rows = yield* settled(
          rowsOf(window),
          (groups) =>
            groups.some(({ rows: each }) => each.some(({ text }) => text.includes(cache[1]))),
          "30 seconds",
        );
        const texts = rows.flatMap(({ rows: each }) => each.map(({ text }) => text));
        expect(texts.filter((text) => text.includes(cache[1]))).toStrictEqual([
          expect.stringContaining("No workspace"),
        ]);
        expect(texts.filter((text) => text.includes(attic[1]))).toStrictEqual([]);
        yield* promise(() => window.page.keyboard.press("Escape"));
        yield* promise(() => window.page.keyboard.press("ControlOrMeta+k"));
        yield* promise(() => boxOf(window).waitFor());
        yield* promise(() => window.page.keyboard.type("no workspace"));
        const byGroup = yield* settled(
          rowsOf(window),
          (groups) =>
            groups.some(({ rows: each }) => each.some(({ text }) => text.includes(cache[1]))),
          "10 seconds",
        );
        expect(
          byGroup
            .flatMap(({ rows: each }) => each.map(({ text }) => text))
            .filter((text) => text.includes(cache[1])),
        ).toStrictEqual([expect.stringContaining("No workspace")]);
        yield* promise(() => window.page.keyboard.press("Escape"));

        const model = { provider: "anthropic", model: "claude-fable-5" };
        yield* script("pico/workspaces/patch", { id: workspace ?? "", archived: true });
        yield* settledGroups(window, ["No workspace"]);
        yield* script("pico/workspaces/patch", { id: workspace ?? "", archived: false });
        yield* settledGroups(window, ["No workspace", "harbor"]);
        const fresh = "01KDVDNA006WS0A7AS7VS1T4N4";
        yield* script("pico/loop/create", { id: fresh, cwd: home.dir, model });
        yield* script("pico/workspaces/open", { workspace: workspace ?? "", session: fresh });
        yield* script("pico/titles/set", { session: fresh, title: "Fresh harbor session" });
        const child = "01KDVDNA006WS0A7AS7VS1T4N5";
        yield* script("pico/sessions/spawn", {
          prompt: "look into the cache",
          cwd: home.dir,
          session: cache[0],
          id: child,
        });
        yield* settled(
          sections(window),
          (now) => now.flatMap(({ rows }) => rows).includes(fresh),
          "30 seconds",
        );
        yield* promise(() => window.page.waitForTimeout(2500));

        const frames = yield* drawnFrames(window);
        expect(frames.length).toBeGreaterThan(0);
        const places = frames.flatMap((groups) =>
          groups.flatMap(([title, ...rows]) => rows.map((row) => `${title}/${row}`)),
        );
        expect(places.filter((place) => place.startsWith("No workspace/")).toSorted()).not.toEqual(
          expect.arrayContaining([`No workspace/${fresh}`]),
        );
        for (const id of [...harborSessions, fresh, child, attic[0]])
          expect(places).not.toContain(`No workspace/${id}`);
        expect(places.some((place) => place.endsWith(`/${child}`))).toBe(false);
        expect(places.some((place) => place.endsWith(`/${attic[0]}`))).toBe(false);
        yield* quit(window);
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "show the five newest of eight with Show 3 more, collapse by their heading, and stay collapsed after the window starts again",
    () =>
      Effect.gen(function* () {
        const { home, ids } = yield* homeWithMany(8);
        const userData = yield* tempDir;
        let window = yield* openedOn(home.home, false, userData);
        yield* settledGroups(window, ["No workspace", "harbor"]);
        const newest = ids.toReversed().slice(0, 5);
        const first = yield* sections(window);
        expect(first[0]?.rows).toStrictEqual(newest);
        expect(
          yield* promise(() =>
            treeOf(window)
              .locator('section[aria-label="No workspace"] button[data-more]')
              .textContent(),
          ),
        ).toBe("Show 3 more");
        yield* promise(() =>
          treeOf(window).locator('section[aria-label="No workspace"] h2 button').click(),
        );
        yield* settled(sections(window), (now) => now[0]?.rows.length === 0);
        yield* pointerAway(window, treeOf(window));
        yield* quit(window);
        window = yield* openedOn(home.home, false, userData);
        yield* settledGroups(window, ["No workspace", "harbor"]);
        yield* idle(window, 1500);
        expect((yield* sections(window))[0]?.rows).toStrictEqual([]);
        yield* quit(window);
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "read and work like the other groups at 390 px with a touch screen",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithNoWorkspace;
        const window = yield* openedOn(home.home);
        const { page } = window;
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
        yield* settledGroups(window, ["No workspace", "harbor"]);
        const seen = yield* promise(() =>
          treeOf(window).evaluate((nav) => {
            const rect = (element: Element | null) => element?.getBoundingClientRect();
            const group = nav.querySelector('section[aria-label="No workspace"]');
            const other = nav.querySelector('section[aria-label="harbor"]');
            return {
              coarse: matchMedia("(pointer: coarse)").matches,
              fits: [group, other].map((each) => (rect(each)?.right ?? 999) <= innerWidth),
              heights: [group, other].map(
                (each) => rect(each?.querySelector("button[data-session]") ?? null)?.height,
              ),
              headings: [group, other].map(
                (each) => rect(each?.querySelector("h2") ?? null)?.height,
              ),
              archive: group?.querySelector("button[aria-label^='Archive ']") === null,
            };
          }),
        );
        expect(seen.coarse).toBe(true);
        expect(seen.fits).toStrictEqual([true, true]);
        expect(seen.heights[0]).toBe(seen.heights[1]);
        expect(seen.headings[0]).toBe(seen.headings[1]);
        yield* promise(() => page.getByText(cache[1], { exact: true }).first().click());
        yield* promise(() =>
          page.locator(`section[aria-label="Session ${cache[0]}"]`).waitFor({ timeout: 30_000 }),
        );
        yield* quit(window);
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "show a draft of no workspace and a session of no workspace in one group, and archive from the row's own button and unarchive in History",
    () =>
      Effect.gen(function* () {
        const { home, script, workspace } = yield* homeWithNoWorkspace;
        const window = yield* openedOn(home.home);
        const { page } = window;
        yield* settledGroups(window, ["No workspace", "harbor"]);

        yield* script("pico/workspaces/patch", { id: workspace ?? "", archived: true });
        yield* settledGroups(window, ["No workspace"]);
        yield* promise(() => newButton(window).click());
        yield* promise(() => newPage(window).field.fill("a draft"));
        const both = yield* settled(
          groupsOf(window),
          (groups) => groups[0]?.length === 4,
          "30 seconds",
        );
        expect(both.map(([title]) => title)).toStrictEqual(["No workspace"]);
        expect(both[0]?.[1]).toContain("a draft");
        expect(both[0]?.slice(2)).toStrictEqual([tide[1], cache[1]]);
        yield* pointerAway(window, treeOf(window));

        const row = treeOf(window).locator(`li:has(button[data-session="${cache[0]}"])`).first();
        yield* promise(() => row.hover());
        yield* promise(() => row.locator("button[aria-label^='Archive ']").click());
        yield* settled(
          sections(window),
          (now) => !now.flatMap(({ rows }) => rows).includes(cache[0]),
        );
        yield* pointerAway(window, treeOf(window));

        yield* promise(() => page.keyboard.press("ControlOrMeta+k"));
        yield* promise(() => boxOf(window).waitFor());
        yield* promise(() => page.keyboard.type("history"));
        yield* settled(rowsOf(window), (shown) =>
          shown.some(({ group, rows }) => group === "Pages" && rows[0]?.selected === true),
        );
        yield* promise(() => page.keyboard.press("Enter"));
        yield* promise(() => historyOf(window).waitFor());
        const unarchive = historyOf(window).getByRole("button", {
          name: `Unarchive ${cache[1]}`,
        });
        yield* promise(() => unarchive.waitFor({ timeout: 30_000 }));
        yield* promise(() => unarchive.click());
        yield* settled(
          sections(window),
          (now) => now[0]?.title === "No workspace" && now[0].rows.includes(cache[0]),
          "30 seconds",
        );
        yield* quit(window);
      }).pipe(Effect.scoped),
    600_000,
  );
});
