// A home for the New tab box, and what a person sees of it in the desktop window.
import * as Effect from "effect/Effect";
import type { Locator } from "playwright";
import type { Window } from "./electron.ts";
import { launchWithKeys, mod, press } from "./keys-home.ts";
import { promise, settled } from "./layout-window.ts";

export const paletteOff = '[plugins."@usepico/palette-ui"]\nenabled = false\n';

export const tabBox = ({ page }: Window) => page.getByRole("dialog", { name: "New tab" });
export const searchBox = ({ page }: Window) => page.getByRole("dialog", { name: "Search" });

export const fieldOf = (box: Locator) => box.getByRole("combobox");

// The groups of an open box, each as its heading and its rows, with the selected rows marked.
export const groupsIn = (box: Locator) =>
  promise(() =>
    box.getByRole("listbox").evaluate((list) =>
      [...list.children].map((group) => ({
        group: group.firstElementChild?.textContent ?? "",
        rows: [...group.querySelectorAll("[role=option]")].map((row) => ({
          text: row.querySelector("span")?.textContent ?? "",
          detail: row.querySelectorAll("span")[1]?.textContent ?? "",
          selected: row.hasAttribute("data-highlighted"),
        })),
      })),
    ),
  );

export const headings = (groups: Effect.Success<ReturnType<typeof groupsIn>>) =>
  groups.map(({ group }) => group);

// Whether the box's field has the focus, which a slow runner gives it late.
export const fieldFocused = (box: Locator) =>
  promise(() => fieldOf(box).evaluate((field) => field === field.ownerDocument.activeElement));

// Waits until the field has the focus, and then types.
export const typeIn = (box: Locator, text: string) =>
  Effect.gen(function* () {
    yield* settled(fieldFocused(box), (focused) => focused, "20 seconds");
    yield* promise(() => fieldOf(box).fill(text));
  });

// Launches the window and waits until Mod+T opens the New tab box: the box listens once the plugins have
// loaded, and a key pressed before shows the dropdown.
export const launchWithTabBox = (home: string, userData: string) =>
  Effect.tap(launchWithKeys(home, userData), (window) =>
    Effect.gen(function* () {
      for (let tries = 0; tries < 60; tries++) {
        yield* press(window, mod("t"));
        const opened = yield* promise(() =>
          tabBox(window)
            .waitFor({ timeout: 500 })
            .then(
              () => true,
              () => false,
            ),
        );
        if (opened) {
          yield* press(window, "Escape");
          return yield* promise(() => tabBox(window).waitFor({ state: "hidden" }));
        }
        yield* press(window, "Escape");
      }
    }),
  );

// Saves a screenshot of the window when NEW_TAB_SHOTS names a folder, for the pictures of a PR.
export const shoot = ({ page }: Window, name: string) => {
  const shots = process.env["NEW_TAB_SHOTS"];
  return shots === undefined
    ? Effect.void
    : promise(() => page.screenshot({ path: `${shots}/${name}.png` }));
};

// Every message field of the window with its text and whether it has the focus.
export const fieldsOf = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("[data-message-field]")].map((field) => ({
        text: [...field.children].map((line) => line.textContent).join("\n"),
        focused: document.activeElement === field,
      })),
    ),
  );
