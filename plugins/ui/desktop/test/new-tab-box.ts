// A home for the New tab box, and what a person sees of it in the desktop window.
import * as Effect from "effect/Effect";
import type { Locator } from "playwright";
import type { Window } from "./electron.ts";
import type { Files } from "./user-plugins.ts";
import { launchWithKeys, mod, press } from "./keys-home.ts";
import { promise, settled } from "./layout-window.ts";

export const tabBox = ({ page }: Window) => page.getByRole("dialog", { name: "New tab" });
export const searchBox = ({ page }: Window) => page.getByRole("dialog", { name: "Search" });

// Opens a box, waits until its field has the focus and its place has stopped moving, reads its left, top
// and width, and closes it.
export const placeOf = (window: Window, box: Locator, open: () => Effect.Effect<unknown>) =>
  Effect.gen(function* () {
    yield* open();
    yield* promise(() => box.waitFor());
    yield* settled(fieldFocused(box), (focused) => focused, "20 seconds");
    const read = () =>
      promise(async () => {
        const at = await box.boundingBox();
        return {
          left: at?.x ?? Number.NaN,
          top: at?.y ?? Number.NaN,
          width: at?.width ?? Number.NaN,
        };
      });
    const found = yield* settled(
      Effect.gen(function* () {
        const before = yield* read();
        yield* Effect.sleep("150 millis");
        const after = yield* read();
        return before.left === after.left &&
          before.top === after.top &&
          before.width === after.width
          ? after
          : null;
      }),
      (at) => at !== null,
      "20 seconds",
    );
    yield* press(window, "Escape");
    yield* promise(() => box.waitFor({ state: "hidden" }));
    return found ?? { left: Number.NaN, top: Number.NaN, width: Number.NaN };
  });

export const fieldOf = (box: Locator) => box.getByRole("combobox");

// The groups of an open box, each as its heading and its rows, with the selected rows marked.
export const groupsIn = (box: Locator) =>
  promise(() =>
    box.getByRole("listbox").evaluate((list) => {
      const within = (parent: Element, id: string) =>
        parent.querySelector(`[data-testid="palette-ui/${id}"]`);
      return [...list.children].map((group) => ({
        group:
          within(group, "group-heading")?.textContent ??
          (() => {
            throw new Error("a group of the box has no heading");
          })(),
        rows: [...group.querySelectorAll("[role=option]")].map((row) => ({
          text:
            within(row, "option-label")?.textContent ??
            (() => {
              throw new Error("a row of the box has no label");
            })(),
          detail: within(row, "option-detail")?.textContent ?? "",
          selected: row.hasAttribute("data-highlighted"),
        })),
      }));
    }),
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

const pluginFiles = (name: string, ui: string): Files => ({
  "package.json": JSON.stringify({
    name: `@me/${name}`,
    type: "module",
    exports: { ".": "./src/index.ts", "./ui": "./src/ui.ts" },
  }),
  "src/index.ts": `import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";

export default Plugin.define(Plugin.api("me/${name}", {}), {
  requires: [UiApi],
  setup: () => Effect.succeed({}),
});
`,
  "src/ui.ts": ui,
});

// A user's plugin that provides the sources me/notes/notes and me/notes/more, and lists the first in the
// New tab box only.
export const notesInNewTab = pluginFiles(
  "notes",
  `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { ActionName } from "@usepico/kernel-api";
import { matchItems, PaletteSource, PaletteUi } from "@usepico/palette-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const notes = "me/notes/notes";
const more = "me/notes/more";

const source = (id: string, label: string) => ({
  search: (query: string) =>
    Stream.succeed(
      matchItems(query, [
        {
          id,
          label,
          run: Effect.succeed({ feature: "pico/settings-ui/settings", props: {}, where: "reveal" as const }),
        },
      ]),
    ),
});

export default UiPlugin.define(
  UiPlugin.api("me/notes", { features: [PaletteSource(notes), PaletteSource(more)] }),
  {
    features: Layer.merge(
      PaletteSource(notes).toLayer(source("tide", "Tide tables to print")),
      PaletteSource(more).toLayer(source("log", "Tide log of the tug")),
    ),
    hooks: [
      PaletteUi.hooks["new-tab"].on("extend", (all) => [
        { type: ActionName.make(notes), title: "Notes" },
        ...all,
      ]),
    ],
  },
);
`,
);

// A user's plugin that tries to list me/notes/more, a group of another plugin, in the New tab box.
export const intruder = pluginFiles(
  "intruder",
  `import { ActionName } from "@usepico/kernel-api";
import { PaletteUi } from "@usepico/palette-ui/api";
import { UiPlugin } from "@usepico/ui/client";

export default UiPlugin.define(UiPlugin.api("me/intruder", {}), {
  hooks: [
    PaletteUi.hooks["new-tab"].on("final", (all) => [
      ...all,
      { type: ActionName.make("me/notes/more"), title: "More" },
    ]),
  ],
});
`,
);
