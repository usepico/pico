import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Locator, Page } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { seedSettings } from "@usepico/settings/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import {
  openFromMenu,
  openFromTree,
  panels,
  promise,
  resize,
  settled,
} from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";

const titleKey = "pico/titles/model";
const notes = `
[plugins."@acme/settings-notes"]
enabled = true
`;
const fable = { provider: "anthropic", model: "claude-fable-5" };
const fable51 = { provider: "anthropic", model: "claude-fable-5-1" };
const fable51High = { ...fable51, effort: "low" };
const opusClosed = "Claude Opus 4.8Low";
const ownerMessage = "model anthropic/nope-9 not found: the provider anthropic does not list it";
const haiku = { provider: "anthropic", model: "claude-haiku-5-5", effort: "low" };
const sonnet = { provider: "anthropic", model: "claude-sonnet-5", effort: "low" };
const opusMoved = "Claude Opus 4.8Medium";
const opusMovedValue = { provider: "anthropic", model: "claude-opus-4-8", effort: "medium" };
const opus = { provider: "anthropic", model: "claude-opus-4-8", effort: "low" };
const session = (n: number) => `01KDVDNA006WS0A7AS7VS1T4S${n}`;
const input = (n: number) => `01KDVDNAZ9GMVY4WD7SY5WV00${n}`;
// Where a run saves the Demo's screenshots, when it is asked to.
const shots = process.env["MODEL_SELECT_SHOTS"];

const trigger = (page: Page, key = titleKey) =>
  page.locator(`[data-field="${key}"] button[aria-haspopup="dialog"]`).first();
const menuOf = (page: Page, name = "Title model") => page.getByRole("dialog", { name });
const field = (page: Page, name: string) => page.locator(`[data-field="${name}"]`).first();
const say = (page: Page) => page.locator("[data-bar] [role=status]");

// Picks the first row that matches the name in the open menu, then its first effort, by the keys of the menu.
const pickWithKeys = (page: Page, search: string) =>
  Effect.gen(function* () {
    yield* promise(() => page.keyboard.type(search));
    yield* promise(() => page.keyboard.press("Enter"));
    yield* promise(() => page.keyboard.press("ArrowRight"));
    yield* promise(() => page.keyboard.press("Enter"));
  });

// Presses a row at its name, left of the effort buttons that the active row draws under the pointer: a press
// in the middle can land on the first of them and pick that effort at once.
const pressRow = (row: Locator) => promise(() => row.click({ position: { x: 24, y: 18 } }));

const askedForEffort = (menu: Locator) =>
  promise(() => menu.getByText("Pick an effort for").waitFor());

const closedText = (page: Page, key = titleKey) =>
  promise(async () => (await trigger(page, key).innerText()).replace(/\s+/g, " ").trim());

const openSettings = (home: { readonly home: string }) =>
  Effect.gen(function* () {
    const window = yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home.home],
      env: envWith(yield* tempDir),
    });
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* openFromMenu(window, 0, "Settings");
    yield* promise(() => trigger(window.page).waitFor());
    return window;
  });

const savedValue = (
  script: (action: string, input: never) => Effect.Effect<unknown>,
  key: string,
) =>
  Effect.map(
    script("pico/settings/list", {} as never),
    (rows) =>
      (rows as ReadonlyArray<{ key: string; value: unknown }>).find((r) => r.key === key)?.value,
  );

// The top of every field the page draws, but those of the save bar, which slides in with the first change.
const rowTops = (page: Page) =>
  promise(() =>
    page.evaluate(() =>
      [...document.querySelectorAll("[data-field]")]
        .filter(
          (each) =>
            !each.closest("[role=dialog]") && !each.getAttribute("data-field")?.startsWith("bar:"),
        )
        .map((each) => [
          each.getAttribute("data-field"),
          Math.round(each.getBoundingClientRect().top),
        ]),
    ),
  );

const titlesAskedFor = (home: {
  readonly titleRequests: ReadonlyArray<{ readonly body: unknown }>;
}) => home.titleRequests.map(({ body }) => (body as { model: string }).model);

const waitForTitleRequests = (
  home: { readonly titleRequests: ReadonlyArray<unknown> },
  count: number,
) =>
  Effect.gen(function* () {
    for (let n = 0; n < 100 && home.titleRequests.length < count; n += 1)
      yield* Effect.sleep("100 millis");
    expect(home.titleRequests).toHaveLength(count);
  });

// Whether the menu leaves the field it belongs to uncovered, so that it stands above or below it.
const clearOf = (menu: Locator, field: Locator) =>
  promise(async () => {
    const [a, b] = await Promise.all([menu.boundingBox(), field.boundingBox()]);
    if (a === null || b === null) throw new Error("no box");
    return a.y + a.height <= b.y + 1 || a.y >= b.y + b.height - 1;
  });

const withinWindow = (page: Page, dialog: Locator) =>
  promise(async () => {
    const box = await dialog.boundingBox();
    const size =
      page.viewportSize() ??
      (await page.evaluate(() => ({ width: innerWidth, height: innerHeight })));
    if (box === null) throw new Error("the menu has no box");
    return (
      box.x >= 0 &&
      box.y >= 0 &&
      box.x + box.width <= size.width &&
      box.y + box.height <= size.height
    );
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the model control of the Settings page", (it) => {
  it.effect(
    "shows None, picks a model and its effort from a menu with search, saves it so that titles go to that model, then saves the empty choice so that they go to the session's own",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(notes);
        yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const project = `${home.dir}/demo`;
        yield* makeDirectory(project);
        const window = yield* openSettings(home);
        const { page } = window;
        expect(yield* promise(() => trigger(page).innerText())).toBe("None");
        yield* promise(() => trigger(page).scrollIntoViewIfNeeded());
        const before = yield* rowTops(page);

        yield* promise(() => trigger(page).click());
        yield* promise(() => menuOf(page).getByRole("option").first().waitFor());
        expect(yield* withinWindow(page, menuOf(page))).toBe(true);
        yield* promise(() => page.keyboard.type("fable 5.1"));
        const found = yield* promise(() =>
          menuOf(page)
            .getByRole("option")
            .evaluateAll((all) => all.map((each) => each.getAttribute("aria-label"))),
        );
        expect(found).toStrictEqual(["Claude Fable 5.1, no effort chosen"]);
        yield* promise(() => page.keyboard.press("Enter"));
        yield* promise(() =>
          menuOf(page).getByText("Pick an effort for Claude Fable 5.1.").waitFor(),
        );
        yield* promise(() => page.keyboard.press("ArrowRight"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* promise(() => menuOf(page).waitFor({ state: "detached" }));
        expect(yield* rowTops(page)).toStrictEqual(before);
        yield* promise(() => say(page).getByText("1 unsaved change").waitFor());
        expect(yield* savedValue(script, titleKey)).toBeNull();

        yield* promise(() => field(page, "bar:main").click());
        yield* promise(() => page.getByText("Saved.").waitFor());
        const saved = (yield* savedValue(script, titleKey)) as {
          provider: string;
          model: string;
          effort: string;
        };
        expect(saved).toStrictEqual(fable51High);

        yield* script("pico/loop/create", { id: session(1), cwd: project, model: fable } as never);
        yield* script("pico/loop/send", {
          session: session(1),
          id: input(1),
          text: "Why does login time out?",
        } as never);
        yield* waitForTitleRequests(home, 1);
        expect(titlesAskedFor(home)).toStrictEqual([saved.model]);

        yield* promise(() => trigger(page).click());
        yield* promise(() => menuOf(page).getByRole("option", { name: "None" }).click());
        yield* promise(() => field(page, "bar:main").click());
        yield* promise(() => page.getByText("Saved.").waitFor());
        expect(yield* savedValue(script, titleKey)).toBeNull();
        yield* script("pico/loop/create", { id: session(2), cwd: project, model: fable } as never);
        yield* script("pico/loop/send", {
          session: session(2),
          id: input(2),
          text: "Why is it slow?",
        } as never);
        yield* waitForTitleRequests(home, 2);
        expect(titlesAskedFor(home)).toStrictEqual([saved.model, fable.model]);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "treats a picked model as any change: Review names it, Undo and Discard bring back the saved value, and a saved model that is not listed shows its id and survives the menu",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(notes);
        yield* seedSettings(`${home.home}/data/@usepico/settings`, {
          [titleKey]: { provider: "anthropic", model: "gone-1" },
        });
        yield* startDaemon(home);
        const window = yield* openSettings(home);
        const { page } = window;
        expect(yield* promise(() => trigger(page).innerText())).toBe("gone-1");
        yield* promise(() => trigger(page).click());
        yield* promise(() => menuOf(page).getByRole("option").first().waitFor());
        yield* promise(() => page.keyboard.press("Escape"));
        yield* promise(() => menuOf(page).waitFor({ state: "detached" }));
        expect(yield* promise(() => trigger(page).innerText())).toBe("gone-1");
        expect(yield* promise(() => page.locator("[data-bar]").getAttribute("data-bar"))).toBe(
          "Clean",
        );

        const pickOpus = Effect.gen(function* () {
          yield* promise(() => trigger(page).click());
          yield* promise(() => menuOf(page).getByRole("option").first().waitFor());
          yield* pickWithKeys(page, "opus 4.8");
          expect(yield* closedText(page)).toBe(opusClosed);
        });
        yield* pickOpus;
        yield* promise(() => say(page).getByText("1 unsaved change").waitFor());
        yield* promise(() => field(page, "bar:review").click());
        const review = yield* promise(() =>
          page.getByRole("list", { name: "Unsaved changes" }).innerText(),
        );
        expect(review).toContain("Title model");
        expect(review).toContain(opus.model);
        expect(review).toContain(opus.effort);
        expect(review).not.toContain("[object Object]");
        yield* promise(() =>
          page
            .getByRole("button", { name: /^Undo Title model/ })
            .first()
            .click(),
        );
        expect(yield* closedText(page)).toBe("gone-1");

        yield* pickOpus;
        yield* promise(() => page.getByRole("button", { name: "Discard" }).click());
        expect(yield* closedText(page)).toBe("gone-1");

        yield* promise(() => page.getByRole("button", { name: /^Reset Title model/ }).click());
        expect(yield* closedText(page)).toBe("None");
        yield* pickOpus;
        yield* promise(() =>
          page
            .getByRole("button", { name: /^Undo Title model/ })
            .first()
            .click(),
        );
        expect(yield* closedText(page)).toBe("gone-1");
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "shows the owner's message at the field for a model refused at Save, with the focus on it, and names and describes the field for assistive technology",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(notes);
        yield* startDaemon(home);
        const window = yield* openSettings(home);
        const { page } = window;
        yield* promise(() =>
          page.evaluate((key) => {
            sessionStorage.setItem(
              "pico/settings-ui/settings",
              JSON.stringify({
                drafts: { [key]: { t: "json", text: '{"provider":"anthropic","model":"nope-9"}' } },
                count: 1,
              }),
            );
          }, titleKey),
        );
        yield* promise(() => page.reload());
        yield* promise(() => trigger(page).waitFor());
        expect(yield* promise(() => trigger(page).innerText())).toBe("nope-9");
        yield* promise(() => field(page, "bar:main").click());
        yield* promise(() =>
          say(page).getByText("Nothing was saved. 1 setting needs a fix.").waitFor(),
        );
        const state = yield* promise(() =>
          trigger(page).evaluate((button) => {
            const text = (ids: string | null) =>
              (ids ?? "")
                .split(" ")
                .map((id) => document.getElementById(id)?.textContent ?? "")
                .join(" ")
                .trim();
            return {
              focused: document.activeElement === button,
              invalid: button.getAttribute("aria-invalid"),
              name: text(button.getAttribute("aria-labelledby")),
              description: text(button.getAttribute("aria-describedby")),
            };
          }),
        );
        expect(state.focused).toBe(true);
        expect(state.invalid).toBe("true");
        expect(state.name).toContain("Title model");
        expect(state.description).toContain("The model that writes titles");
        expect(state.description).toContain(ownerMessage);
        yield* promise(() =>
          page.locator(`[data-setting="${titleKey}"]`).getByText(ownerMessage).waitFor(),
        );
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "moves no row while the menu opens, searches, picks and closes, and keeps the menu whole in the window at 900, 390 and 320 px, also for a field at the bottom while the save bar shows",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(notes);
        yield* startDaemon(home);
        const window = yield* openSettings(home);
        const { page } = window;
        for (const width of [900, 390, 320]) {
          yield* resize(window, width, 640);
          yield* Effect.sleep("300 millis");
          expect(yield* promise(() => page.evaluate(() => innerWidth))).toBe(width);
          yield* promise(() =>
            page.locator('[data-field="acme/settings-notes/sort"]').first().selectOption("oldest"),
          );
          yield* promise(() => say(page).getByText("1 unsaved change").waitFor());
          yield* promise(() => trigger(page).scrollIntoViewIfNeeded());
          const before = yield* rowTops(page);
          yield* promise(() => trigger(page).click());
          yield* promise(() => menuOf(page).getByRole("option").first().waitFor());
          yield* promise(() =>
            menuOf(page).evaluate((menu) =>
              Promise.all(menu.getAnimations().map((a) => a.finished)),
            ),
          );
          expect(yield* rowTops(page)).toStrictEqual(before);
          expect(yield* withinWindow(page, menuOf(page))).toBe(true);
          // Where neither side has room for the whole menu, as at 390 and 320 px, the menu covers its field.
          if (width === 900) expect(yield* clearOf(menuOf(page), trigger(page))).toBe(true);
          if (shots) yield* promise(() => page.screenshot({ path: `${shots}/open-${width}.png` }));
          yield* promise(() => page.keyboard.type("opus"));
          expect(yield* rowTops(page)).toStrictEqual(before);
          yield* promise(() => page.keyboard.press("Escape"));
          yield* promise(() => menuOf(page).waitFor({ state: "detached" }));
          expect(yield* rowTops(page)).toStrictEqual(before);
          yield* promise(() => trigger(page).click());
          yield* promise(() => menuOf(page).getByRole("option").first().waitFor());
          yield* pickWithKeys(page, "opus 4.8");
          yield* promise(() => menuOf(page).waitFor({ state: "detached" }));
          expect(yield* closedText(page)).toBe(opusClosed);
          expect(yield* rowTops(page)).toStrictEqual(before);
          yield* promise(() => page.getByRole("button", { name: "Discard" }).click());
          expect(yield* closedText(page)).toBe("None");
        }
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "keeps the menu whole in the window when the window shrinks while it is open and the field ends up outside",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(notes);
        yield* startDaemon(home);
        const window = yield* openSettings(home);
        const { page } = window;
        yield* resize(window, 390, 852);
        yield* Effect.sleep("300 millis");
        yield* promise(() => trigger(page).click());
        yield* promise(() => menuOf(page).getByRole("option").first().waitFor());
        yield* resize(window, 390, 516);
        yield* Effect.sleep("500 millis");
        const fieldTop = yield* promise(async () => (await trigger(page).boundingBox())?.y ?? 0);
        expect(fieldTop).toBeGreaterThanOrEqual(516);
        expect(yield* withinWindow(page, menuOf(page))).toBe(true);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "keeps an unsaved pick, and the menu lists the models it already read, while pico is gone",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(notes);
        const daemon = yield* startDaemon(home);
        const window = yield* openSettings(home);
        const { page } = window;
        yield* promise(() => trigger(page).click());
        yield* pressRow(menuOf(page).getByRole("option", { name: /^Claude Opus 4.8/ }));
        yield* askedForEffort(menuOf(page));
        yield* promise(() => page.keyboard.press("ArrowRight"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* promise(() => say(page).getByText("1 unsaved change").waitFor());
        expect(yield* closedText(page)).toBe(opusClosed);
        yield* promise(() => trigger(page).click());
        yield* promise(() => menuOf(page).getByRole("option").first().waitFor());
        yield* daemon.stop;
        yield* promise(() => page.keyboard.press("Escape"));
        yield* promise(() => trigger(page).click());
        yield* promise(() => menuOf(page).waitFor());
        yield* Effect.sleep("1500 millis");
        const offline = yield* promise(() => menuOf(page).innerText());
        expect(offline).toContain("Claude Opus 4.8");
        expect(offline).toContain("None");
        yield* promise(() => page.keyboard.press("Escape"));
        expect(yield* closedText(page)).toBe(opusClosed);
        expect(yield* promise(() => say(page).innerText())).toContain("1 unsaved change");
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "draws the control for a setting of a plugin that knows nothing of it, whether the type is a ModelRef or a list of them",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(notes);
        yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const window = yield* openSettings(home);
        const { page } = window;
        const reviewer = "acme/settings-notes/reviewer";
        expect(yield* promise(() => trigger(page, reviewer).innerText())).toBe("None");
        yield* promise(() => trigger(page, reviewer).click());
        yield* pressRow(
          menuOf(page, "Reviewer model").getByRole("option", { name: /^Claude Haiku 5.5/ }),
        );
        yield* askedForEffort(menuOf(page, "Reviewer model"));
        yield* promise(() => page.keyboard.press("ArrowRight"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* promise(() => field(page, "acme/settings-notes/panel#add").click());
        const item = page.locator('[data-field^="acme/settings-notes/panel#"][role=group]').first();
        yield* promise(() => item.locator("button[aria-haspopup=dialog]").click());
        yield* pressRow(
          page
            .getByRole("dialog")
            .getByRole("option", { name: "Claude Sonnet 5, no effort chosen" }),
        );
        yield* askedForEffort(page.getByRole("dialog"));
        yield* promise(() => page.keyboard.press("ArrowRight"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* promise(() => field(page, "bar:main").click());
        yield* promise(() => page.getByText("Saved.").waitFor());
        expect(yield* savedValue(script, reviewer)).toStrictEqual(haiku);
        expect(yield* savedValue(script, "acme/settings-notes/panel")).toStrictEqual([sonnet]);
      }).pipe(Effect.scoped),
    240_000,
  );
  it.effect(
    "opens from the keyboard with Enter without picking, then searches, moves, changes the effort and picks by keys, and gives the focus back to the field on Escape",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(notes);
        yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const window = yield* openSettings(home);
        const { page } = window;
        yield* promise(() => trigger(page).focus());
        yield* promise(() => page.keyboard.press("Enter"));
        yield* promise(() => menuOf(page).getByRole("option").first().waitFor());
        expect(yield* promise(() => page.locator("[data-bar]").getAttribute("data-bar"))).toBe(
          "Clean",
        );
        expect(yield* closedText(page)).toBe("None");
        yield* promise(() => page.keyboard.type("opus 4.8"));
        yield* promise(() =>
          menuOf(page)
            .getByRole("option", { name: /^Claude Opus 4.8/ })
            .waitFor(),
        );
        yield* promise(() => page.keyboard.press("ArrowDown"));
        yield* promise(() => page.keyboard.press("ArrowUp"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* promise(() => menuOf(page).getByText("Pick an effort for").waitFor());
        yield* promise(() => page.keyboard.press("ArrowRight"));
        yield* promise(() => page.keyboard.press("ArrowRight"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* promise(() => menuOf(page).waitFor({ state: "detached" }));
        expect(yield* closedText(page)).toBe(opusMoved);
        expect(
          yield* promise(() =>
            trigger(page).evaluate((button) => document.activeElement === button),
          ),
        ).toBe(true);
        yield* promise(() => field(page, "bar:main").click());
        yield* promise(() => page.getByText("Saved.").waitFor());
        expect(yield* savedValue(script, titleKey)).toStrictEqual(opusMovedValue);

        yield* promise(() => trigger(page).focus());
        yield* promise(() => page.keyboard.press("Enter"));
        yield* promise(() => menuOf(page).getByRole("option").first().waitFor());
        yield* promise(() => page.keyboard.press("Escape"));
        yield* promise(() => menuOf(page).waitFor({ state: "detached" }));
        expect(
          yield* promise(() =>
            trigger(page).evaluate((button) => document.activeElement === button),
          ),
        ).toBe(true);
        expect(yield* savedValue(script, titleKey)).toStrictEqual(opusMovedValue);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "leaves the chat's picker working while pico/settings-ui is off",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith('[plugins."@usepico/settings-ui"]\nenabled = false\n');
        yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const project = `${home.dir}/demo`;
        yield* makeDirectory(project);
        const { id: workspace } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [project],
        } as never)) as { readonly id: string };
        yield* script("pico/loop/create", { id: session(1), cwd: project, model: fable } as never);
        yield* script("pico/workspaces/open", { workspace, session: session(1) } as never);
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromTree(window, session(1));
        const chip = page.getByRole("button", { name: /^Model: / });
        yield* promise(() => chip.click());
        const popup = page.getByRole("dialog", { name: "Model" });
        yield* promise(() => popup.getByRole("option").first().waitFor());
        yield* promise(() => page.keyboard.type("opus 4.8"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* promise(() => page.keyboard.press("ArrowRight"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* promise(() => popup.waitFor({ state: "detached" }));
        yield* promise(() =>
          page.getByRole("button", { name: /^Model: Claude Opus 4.8/ }).waitFor(),
        );
        yield* promise(() => page.getByRole("button", { name: "Open a tab" }).first().click());
        yield* promise(() =>
          page.getByRole("option").or(page.getByRole("menuitem")).first().waitFor(),
        );
        expect(
          yield* promise(() =>
            page
              .getByRole("option", { name: "Settings", exact: true })
              .or(page.getByRole("menuitem", { name: "Settings", exact: true }))
              .count(),
          ),
        ).toBe(0);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "draws the JSON field, and saves what is typed in it, while pico/models-ui is off",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(
          `${notes}\n[plugins."@usepico/models-ui"]\nenabled = false\n`,
        );
        yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "Settings");
        const { page } = window;
        const json = field(page, titleKey);
        yield* promise(() => json.waitFor());
        expect(yield* promise(() => json.evaluate((each) => each.tagName))).toBe("TEXTAREA");
        yield* promise(() => json.fill('{"provider":"anthropic","model":"claude-fable-5"}'));
        yield* promise(() => field(page, "bar:main").click());
        yield* promise(() => page.getByText("Saved.").waitFor());
        expect(yield* savedValue(script, titleKey)).toStrictEqual(fable);
      }).pipe(Effect.scoped),
    240_000,
  );
});
