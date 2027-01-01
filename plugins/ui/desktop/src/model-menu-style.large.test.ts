import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Page } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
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

const session = "01KDVDNA006WS0A7AS7VS1T4S1";
const notes = `
[plugins."@acme/settings-notes"]
enabled = true
`;

// What a page's own rules for p, button and input must not change in the model menu: the computed
// style of one element of each kind the menu draws. Sizes and places follow the page, not the rules.
const kinds = {
  popup: '[role="dialog"]',
  search: '[role="dialog"] input[role="combobox"]',
  heading: '[role="dialog"] [role="group"] > p',
  row: '[role="dialog"] [role="option"]:not([data-active])',
  rowName: '[role="dialog"] [role="option"]:not([data-active]) > span',
  active: '[role="dialog"] [role="option"][data-active]',
  effort: '[role="dialog"] [role="option"][data-active] button',
  pressedEffort: '[role="dialog"] [role="option"][data-active] button[aria-pressed="true"]',
  hint: '[role="dialog"] [role="status"]',
};
const placed = new Set([
  "width",
  "height",
  "inline-size",
  "block-size",
  "min-width",
  "min-height",
  "max-height",
  "max-block-size",
  "perspective-origin",
  "transform-origin",
  "inset",
  "top",
  "left",
  "right",
  "bottom",
  "inset-block-start",
  "inset-block-end",
  "inset-inline-start",
  "inset-inline-end",
  "translate",
]);

// The menu takes the text size and line height of the place it stands in (14 px on the Settings page, the
// app's size in the chat), so the popup, the search and the rows differ in these two by design.
const inherited = new Set(["popup", "search", "row", "rowName", "active"]);
const fromPlace = new Set(["font-size", "line-height"]);

const stylesOf = (page: Page) =>
  promise(() =>
    page.evaluate(
      ([selectors, skipped, inherit, fromPlace]) => {
        const out: Record<string, Record<string, string> | null> = {};
        for (const [kind, selector] of Object.entries(selectors)) {
          const found = document.querySelector(selector);
          if (found === null) {
            out[kind] = null;
            continue;
          }
          const style = getComputedStyle(found);
          const props: Record<string, string> = {};
          for (const name of Array.from(style))
            if (
              !name.startsWith("--") &&
              !skipped.includes(name) &&
              !(inherit.includes(kind) && fromPlace.includes(name))
            )
              props[name] = style.getPropertyValue(name);
          out[kind] = props;
        }
        return out;
      },
      [kinds, [...placed], [...inherited], [...fromPlace]] as const,
    ),
  );

const openMenu = (page: Page, trigger: ReturnType<Page["locator"]>) =>
  Effect.gen(function* () {
    yield* promise(() => trigger.click());
    yield* promise(() =>
      expect
        .poll(
          () =>
            page
              .getByRole("dialog")
              .getByTestId("models-ui/option")
              .filter({ visible: true })
              .count(),
          { timeout: 30_000 },
        )
        .toBeGreaterThan(0),
    );
    yield* promise(() => page.keyboard.type("opus"));
    yield* Effect.sleep("400 millis");
  });

const collect = (page: Page, trigger: ReturnType<Page["locator"]>) =>
  Effect.gen(function* () {
    yield* openMenu(page, trigger);
    const settled = yield* stylesOf(page);
    yield* promise(() => page.keyboard.press("Enter"));
    yield* promise(() =>
      page
        .getByRole("dialog")
        .getByText(/^Pick an effort for/)
        .waitFor(),
    );
    const asking = (yield* stylesOf(page))["hint"] ?? null;
    yield* promise(() => page.keyboard.press("Escape"));
    yield* promise(() => page.getByRole("dialog").waitFor({ state: "detached" }));
    const all: Record<string, Record<string, string> | null> = { ...settled, asking };
    return all;
  });

const differences = (
  chat: Record<string, Record<string, string> | null>,
  settings: Record<string, Record<string, string> | null>,
) =>
  Object.entries(chat).flatMap(([kind, props]) =>
    Object.keys(props ?? {})
      .concat(Object.keys(settings[kind] ?? {}))
      .filter((name, at, all) => all.indexOf(name) === at)
      .filter((name) => props?.[name] !== settings[kind]?.[name])
      .map((name) => `${kind} ${name}: chat ${props?.[name]} / settings ${settings[kind]?.[name]}`),
  );

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the model menu", (it) => {
  it.effect(
    "has the same computed style of each of its elements in the chat and on the Settings page, at 900 and 390 px",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(notes);
        yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const project = `${home.dir}/demo`;
        yield* makeDirectory(project);
        const { id: workspace } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [project],
        } as never)) as { readonly id: string };
        yield* script("pico/loop/create", {
          id: session,
          cwd: project,
          model: { provider: "anthropic", model: "claude-fable-5" },
        } as never);
        yield* script("pico/workspaces/open", { workspace, session } as never);
        const launch = Effect.gen(function* () {
          return yield* openApp(yield* BuiltApp, {
            userData: yield* tempDir,
            args: ["--home", home.home],
            env: envWith(yield* tempDir),
          });
        });
        const chatWindow = yield* launch;
        yield* settled(panels(chatWindow), (shown) => shown.length === 1);
        yield* openFromTree(chatWindow, session);
        const settingsWindow = yield* launch;
        yield* settled(panels(settingsWindow), (shown) => shown.length === 1);
        yield* openFromMenu(settingsWindow, 0, "Settings");
        const chip = chatWindow.page.getByRole("button", { name: /^Model: / });
        const field = settingsWindow.page
          .locator('[data-field="pico/titles/model"]')
          .getByTestId("models-ui/select");
        yield* promise(() => chip.waitFor());
        yield* promise(() => field.waitFor());
        const gapBelowHint = (locator: ReturnType<Page["locator"]>) =>
          promise(() =>
            locator.evaluate((element) => {
              const hint = document.getElementById(
                (element.getAttribute("aria-describedby") ?? "").split(" ")[0] ?? "",
              );
              return (
                element.getBoundingClientRect().top - (hint?.getBoundingClientRect().bottom ?? NaN)
              );
            }),
          );
        const textField = settingsWindow.page.locator(
          'input[data-field="pico/pi-providers/authFile"]',
        );
        yield* promise(() => textField.waitFor());
        expect(yield* gapBelowHint(textField)).toBeGreaterThan(0);
        expect(yield* gapBelowHint(field)).toBe(yield* gapBelowHint(textField));
        for (const width of [900, 390]) {
          yield* resize(chatWindow, width, 700);
          yield* resize(settingsWindow, width, 700);
          yield* Effect.sleep("300 millis");
          const chat = yield* collect(chatWindow.page, chip);
          const settings = yield* collect(settingsWindow.page, field);
          for (const kind of ["search", "heading", "row", "active", "effort", "hint", "asking"])
            expect(settings[kind], `${kind} at ${width}`).not.toBeNull();
          expect(differences(chat, settings), `at ${width} px`).toStrictEqual([]);
        }
      }).pipe(Effect.scoped),
    240_000,
  );
});
