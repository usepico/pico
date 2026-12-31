import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Locator, Page } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp } from "../test/electron.ts";
import { launch, pickSidebar, promise, settled } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";
import { draftsAside, pins, rows } from "../test/row-plugins.ts";
import { newPage, pressNew } from "../test/new-session.ts";
import {
  standInForClipboard,
  copiedIn,
  noticeOf,
  pointerAway,
  treeOf,
} from "../test/session-menus.ts";
import { written } from "../test/user-plugins.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const ids = [1, 2, 3].map((n) => `01KDVDNA006WS0A7AS7VS1T4S${n}`) as [string, string, string];

const start = (
  plugins: ReadonlyArray<ReturnType<typeof rows>>,
  extra?: ReturnType<typeof pins>,
  made: ReadonlyArray<string> = ids,
) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith();
    for (const [at, files] of plugins.entries()) yield* written(home.home, `rows${at}`, files);
    if (extra !== undefined) yield* written(home.home, "pins", extra);
    const { report } = yield* startDaemon(home);
    for (const line of report.split("\n"))
      if (line.startsWith("@me/")) expect(line).toMatch(/ on$/u);
    const script = yield* scriptOn(home.home);
    const { id: workspace } = (yield* script("pico/workspaces/create", {
      name: "harbor",
      projects: [home.dir],
    })) as { readonly id: string };
    for (const session of made) {
      yield* script("pico/loop/create", { id: session, cwd: home.dir, model });
      yield* script("pico/workspaces/open", { workspace, session });
    }
    const window = yield* launch(home.home, yield* tempDir);
    yield* standInForClipboard(window);
    yield* pickSidebar(window, "Sessions");
    yield* promise(() => rowOf(treeOf(window), made[0] ?? ids[0]).waitFor());
    return { window, script, workspace, dir: home.dir };
  });

// By its label, not its role: a role query skips what an open menu hides.
const opened = (page: Page) => page.locator('[aria-label^="Session "]');
const rowTestId = "workspaces-ui/session-row";
// The row of one session: every row has the same test id, and the id of its session is on the button inside.
const rowOf = (tree: Locator, session: string) =>
  tree.getByTestId(rowTestId).filter({ has: tree.page().locator(`[data-session="${session}"]`) });
const openerOf = (tree: Locator, session: string) =>
  rowOf(tree, session).getByRole("button", { name: "New session", exact: true });
const idsShown = (tree: Locator) =>
  tree
    .getByTestId(rowTestId)
    .evaluateAll((rows) =>
      rows.map((row) => row.querySelector("[data-session]")?.getAttribute("data-session")),
    );
const menuOpen = (page: Page) => page.getByRole("menu");

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the session rows of a plugin in the desktop window", (it) => {
  it.effect(
    "draws two lines and a button in each row, with a Pinned group on top, and the row's click, keys and menu work on every part of it while the button runs alone",
    () =>
      Effect.gen(function* () {
        const { window } = yield* start([rows("rows")], pins("pins"));
        const { page } = window;
        const tree = treeOf(window);

        const headings = yield* promise(() => tree.getByRole("heading").allInnerTexts());
        expect(headings).toStrictEqual(["Pinned", "harbor"]);
        const pinned = tree.getByRole("region", { name: "Pinned" }).getByTestId(rowTestId);
        expect(yield* promise(() => pinned.count())).toBe(2);
        expect(
          yield* promise(() =>
            tree.getByRole("region", { name: "harbor" }).getByTestId(rowTestId).count(),
          ),
        ).toBe(1);

        // The plugin pins the first two sessions, and the third stays in its workspace.
        const [top, middle, bottom] = ids;
        expect(yield* promise(() => idsShown(tree))).toStrictEqual([top, middle, bottom]);
        const row = rowOf(tree, top);
        const [first, second, whole] = yield* promise(async () => [
          await row.locator("[data-line=title]").boundingBox(),
          await row.locator("[data-line=made]").boundingBox(),
          await row.boundingBox(),
        ]);
        expect(second?.y ?? 0).toBeGreaterThan((first?.y ?? 0) + (first?.height ?? 0) - 1);
        expect(first?.height).not.toBe(second?.height);
        expect(whole?.height).toBeGreaterThan(32);

        // One control opens the session, named by its title, and the plugin's button is beside it.
        const openers = yield* promise(() =>
          tree
            .getByTestId(rowTestId)
            .getByRole("button", { name: "New session", exact: true })
            .count(),
        );
        expect(openers).toBe(3);
        expect(yield* promise(() => openerOf(tree, top).locator("button").count())).toBe(0);
        const copy = row.getByRole("button", { name: /^Copy ID of/u });
        expect(yield* promise(() => copy.count())).toBe(1);

        // The tooltip of the row is on its one element, over the row's own button and over the plugin's text, and a
        // title of the plugin's own, on its button, wins there.
        const tipAt = (target: Locator) =>
          promise(() =>
            target.evaluate((element) => {
              const box = element.getBoundingClientRect();
              const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
              const titles: Array<string> = [];
              for (let at = hit; at !== null; at = at.parentElement)
                if (at.hasAttribute("title")) titles.push(at.getAttribute("title") ?? "");
              return titles;
            }),
          );
        expect(
          (yield* tipAt(openerOf(tree, top))).map((tip) => tip.split("\n").at(-1)),
        ).toStrictEqual([top]);
        expect(yield* tipAt(row.locator("[data-line=made]"))).toHaveLength(1);
        expect(yield* tipAt(copy)).toStrictEqual(["Copy the id", expect.stringContaining(top)]);

        // A click on the text of the row, on a part that is not a control, opens the session in place.
        yield* promise(() => row.locator("[data-line=made]").click({ force: true }));
        yield* promise(() => opened(page).waitFor());
        expect(yield* promise(() => opened(page).count())).toBe(1);
        // Enter on the row's button, and Command+Enter beside.
        yield* promise(async () => {
          await openerOf(tree, middle).focus();
          await page.keyboard.press("Enter");
        });
        yield* promise(async () => {
          await openerOf(tree, bottom).focus();
          await page.keyboard.press("ControlOrMeta+Enter");
        });
        yield* settled(
          promise(() => opened(page).filter({ visible: true }).count()),
          (count) => count === 2,
          "30 seconds",
        );
        expect(yield* promise(() => opened(page).filter({ visible: true }).count())).toBe(2);

        // The plugin's button copies the id and neither a click nor Enter on it opens the session.
        const before = yield* promise(() => opened(page).count());
        yield* promise(() => copy.click());
        yield* promise(() =>
          page.waitForFunction(() => Reflect.get(globalThis, "copied") !== undefined),
        );
        expect(yield* copiedIn(window)).toBe(top);
        yield* promise(async () => {
          await copy.focus();
          await page.keyboard.press("Enter");
          await page.keyboard.press("ControlOrMeta+Enter");
        });
        yield* promise(() => page.waitForTimeout(300));
        expect(yield* promise(() => opened(page).count())).toBe(before);

        // Tab from the row's button reaches the plugin's button.
        yield* promise(async () => {
          await openerOf(tree, top).focus();
          await page.keyboard.press("Tab");
        });
        expect(yield* promise(() => page.evaluate(() => document.activeElement?.textContent))).toBe(
          "Copied",
        );

        // A right click on the text and on the button, and the Menu key on the row's button, open the menu.
        for (const target of [row.locator("[data-line=made]"), copy]) {
          yield* promise(async () => {
            await target.click({ button: "right", force: true });
            await menuOpen(page).waitFor();
          });
          expect(yield* promise(() => page.getByRole("menuitem").allInnerTexts())).toStrictEqual([
            "Pin",
            "Open to the side",
            "Copy ID",
            "Archive",
          ]);
          yield* promise(async () => {
            await page.keyboard.press("Escape");
            await menuOpen(page).waitFor({ state: "hidden" });
          });
        }
        yield* promise(async () => {
          await openerOf(tree, middle).focus();
          await page.keyboard.press("ContextMenu");
          await menuOpen(page).waitFor();
        });
        yield* promise(async () => {
          await page.keyboard.press("Escape");
          await menuOpen(page).waitFor({ state: "hidden" });
        });

        // A tap on the button, in touch emulation, runs it alone.
        const cdp = yield* promise(() => page.context().newCDPSession(page));
        yield* promise(() =>
          cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 }),
        );
        const count = yield* promise(() => opened(page).count());
        const point = yield* promise(async () => {
          const box = await copy.boundingBox();
          if (box === null) throw new Error("no box");
          return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        });
        const touch = (type: "touchStart" | "touchEnd") =>
          promise(() =>
            cdp.send("Input.dispatchTouchEvent", {
              type,
              touchPoints: type === "touchStart" ? [point] : [],
            }),
          );
        yield* promise(() => page.evaluate(() => Reflect.set(globalThis, "copied", undefined)));
        // Both messages go out at once: the menu opens at a touch that lasts 500 ms, and a tap whose two
        // messages wait for each other's answers can last that long on a loaded runner.
        yield* promise(() =>
          Promise.all([
            cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] }),
            cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }),
          ]),
        );
        yield* promise(() =>
          page
            .waitForFunction(() => Reflect.get(globalThis, "copied") !== undefined, undefined, {
              timeout: 5_000,
            })
            .catch(async (cause: unknown) => {
              const state = await page.evaluate(() => ({
                menuOpen: document.querySelector("[role=menu]") !== null,
                popupOpenRows: document.querySelectorAll("nav [data-popup-open]").length,
              }));
              throw new Error(
                `the tap right after the menu closed did not run the button: ${JSON.stringify(state)}`,
                { cause },
              );
            }),
        );
        expect(yield* copiedIn(window)).toBe(top);
        expect(yield* promise(() => opened(page).count())).toBe(count);

        // A long press on it opens the row's menu and does not run it.
        yield* promise(() => page.evaluate(() => Reflect.set(globalThis, "copied", undefined)));
        yield* touch("touchStart");
        yield* promise(() => menuOpen(page).waitFor());
        yield* touch("touchEnd");
        // The click that some browsers send when the finger lifts is swallowed too.
        // The menu hides the button from a role query, so it is found by its label.
        yield* promise(() =>
          row.getByLabel(/^Copy ID of/u).evaluate((button) => (button as HTMLElement).click()),
        );
        yield* promise(() => page.waitForTimeout(400));
        expect(yield* copiedIn(window)).toBeUndefined();
        expect(yield* promise(() => opened(page).count())).toBe(count);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "puts a session that is made, titled, archived and brought back, deleted, or started as a draft without a workspace in the right group of a plugin",
    () =>
      Effect.gen(function* () {
        const at = (n: number) => `01KDVDNA0${n}6WS0A7AS7VS1T4S${n}`;
        const { window, script, workspace, dir } = yield* start([], pins("pins"), [
          at(1),
          at(2),
          at(3),
        ]);
        const { page } = window;
        const tree = treeOf(window);
        // Each group by its heading, each row by its title and the id after it.
        const groups = () =>
          promise(() =>
            tree.getByRole("region").evaluateAll(
              (sections, rowId) =>
                sections.map((section) => [
                  section.getAttribute("aria-label"),
                  ...[...section.querySelectorAll(`[data-testid="${rowId}"]`)].map((row) =>
                    (row.getAttribute("title") ?? row.textContent ?? "")
                      .split("\n")
                      .filter((_, nth, lines) => nth === 0 || nth === lines.length - 1)
                      .join(" "),
                  ),
                ]),
              rowTestId,
            ),
          );
        const until = (check: (shown: ReadonlyArray<ReadonlyArray<string | null>>) => boolean) =>
          settled(groups(), check);
        const named = (n: number, title = "New session") => `${title} ${at(n)}`;

        expect(yield* groups()).toStrictEqual([
          ["Pinned", named(3), named(2)],
          ["harbor", named(1)],
        ]);

        // A session that is made, the newest, is pinned and pushes the oldest pinned one down.
        yield* script("pico/loop/create", { id: at(4), cwd: dir, model });
        yield* script("pico/workspaces/open", { workspace, session: at(4) });
        yield* until((shown) => shown[0]?.length === 3 && shown[0][1] === named(4));
        expect(yield* groups()).toStrictEqual([
          ["Pinned", named(4), named(3)],
          ["harbor", named(2), named(1)],
        ]);

        // A title it is given shows in the row.
        yield* script("pico/titles/set", { session: at(2), title: "Retitled" });
        yield* until((shown) => shown[1]?.[1] === named(2, "Retitled"));

        // An archived session leaves every group, and Undo puts it back in its own.
        yield* promise(async () => {
          await rowOf(tree, at(4)).click({ button: "right" });
          await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
        });
        yield* until((shown) => !JSON.stringify(shown).includes(at(4)));
        // The pointer is on the list, which keeps a session that the plugin moved to Pinned in its group until it leaves.
        yield* pointerAway(window, tree);
        yield* until((shown) => shown[0]?.[1] === named(3));
        expect(yield* groups()).toStrictEqual([
          ["Pinned", named(3), named(2, "Retitled")],
          ["harbor", named(1)],
        ]);
        expect(yield* noticeOf(window)).toContain("Archived");
        yield* promise(() => tree.getByRole("button", { name: "Undo" }).click());
        // The notice goes from under the pointer, which may then be on the list and keeps Pinned as it was drawn.
        yield* pointerAway(window, tree);
        yield* until((shown) => shown[0]?.[1] === named(4));
        expect(yield* groups()).toStrictEqual([
          ["Pinned", named(4), named(3)],
          ["harbor", named(2, "Retitled"), named(1)],
        ]);

        // A session that is deleted is gone, and does not come back.
        yield* script("pico/loop/archive", { session: at(3), archived: true });
        yield* script("pico/loop/delete", { session: at(3) });
        yield* until((shown) => !JSON.stringify(shown).includes(at(3)));
        expect(yield* groups()).toStrictEqual([
          ["Pinned", named(4), named(2, "Retitled")],
          ["harbor", named(1)],
        ]);

        // A draft that has no workspace, as none is open, is in No workspace, which the plugin leaves where it is.
        yield* script("pico/workspaces/patch", { id: workspace, archived: true });
        yield* until((shown) => JSON.stringify(shown) === '[["Pinned"]]');
        yield* pressNew(window);
        yield* promise(() => newPage(window).field.fill("a draft"));
        yield* until((shown) => shown.some(([heading]) => heading === "No workspace"));
        const [pinned, unplaced] = yield* groups();
        expect(pinned).toStrictEqual(["Pinned"]);
        expect(unplaced).toStrictEqual([
          "No workspace",
          expect.stringMatching(/^a draft [0-9A-Z]{26}$/u),
        ]);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "falls back to pico's own row of the one session whose view throws at a later update, and the others keep the plugin's",
    () =>
      Effect.gen(function* () {
        const { window, script } = yield* start([rows("rows", "crash-later")]);
        const tree = treeOf(window);
        const own = tree.getByTestId("workspaces-ui/own-row-title");
        expect(yield* promise(() => tree.locator("[data-line=title]").count())).toBe(3);
        yield* script("pico/titles/set", { session: ids[1], title: "Boom" });
        yield* promise(() => own.waitFor());
        expect(yield* promise(() => own.allInnerTexts())).toStrictEqual(["Boom"]);
        expect(yield* promise(() => tree.locator("[data-line=title]").count())).toBe(2);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "shows pico's own rows where the plugin's view throws, and where two plugins replace the row",
    () =>
      Effect.gen(function* () {
        for (const files of [[rows("rows", "crash")], [rows("rows"), rows("other")]]) {
          const { window } = yield* start(files);
          const tree = treeOf(window);
          const own = tree.getByTestId("workspaces-ui/own-row-title");
          expect(yield* promise(() => tree.getByTestId(rowTestId).count())).toBe(3);
          expect(yield* promise(() => tree.locator("[data-line]").count())).toBe(0);
          expect(yield* promise(() => own.count())).toBe(3);
          expect(
            yield* promise(() =>
              rowOf(tree, ids[0])
                .boundingBox()
                .then((b) => b?.height),
            ),
          ).toBe(32);
        }
      }).pipe(Effect.scoped),
    240_000,
  );
  it.effect(
    "gives the focus to a discarded draft that Undo brings back in the group of a plugin",
    () =>
      Effect.gen(function* () {
        const { window } = yield* start([], draftsAside("aside"));
        const tree = treeOf(window);
        const aside = tree.getByRole("region", { name: "Aside" });
        const draftRow = aside.getByTestId(rowTestId);
        yield* pressNew(window);
        yield* promise(() => newPage(window).field.fill("a draft"));
        yield* promise(() => draftRow.waitFor());
        yield* promise(() => aside.getByRole("button", { name: /^Discard draft/u }).click());
        yield* promise(() => draftRow.waitFor({ state: "detached" }));
        yield* promise(() => tree.getByRole("button", { name: "Undo" }).click());
        yield* promise(() => draftRow.waitFor());
        const focused = aside.locator(":focus");
        yield* settled(
          promise(() => focused.count()),
          (count) => count === 1,
        );
        expect(yield* promise(() => focused.textContent())).toContain("a draft");
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "keeps pico's own rows and headings 44 px high on a touch screen, with no plugin and where a plugin's view throws",
    () =>
      Effect.gen(function* () {
        for (const files of [[], [rows("rows", "crash")]]) {
          const { window } = yield* start(files);
          const { page } = window;
          const cdp = yield* promise(() => page.context().newCDPSession(page));
          yield* promise(() =>
            cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 }),
          );
          yield* promise(() => page.waitForFunction(() => matchMedia("(pointer: coarse)").matches));
          const tree = treeOf(window);
          const heights = (target: Locator) =>
            promise(() =>
              target.evaluateAll((all) => all.map((each) => each.getBoundingClientRect().height)),
            );
          expect(
            yield* heights(
              tree.getByTestId(rowTestId).getByRole("button", { name: "New session", exact: true }),
            ),
          ).toStrictEqual([44, 44, 44]);
          expect(yield* heights(tree.getByRole("heading"))).toStrictEqual([44]);
        }
      }).pipe(Effect.scoped),
    240_000,
  );
});
