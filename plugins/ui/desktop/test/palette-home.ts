// A home with the workspace harbor, three titled sessions, and a user's plugin that adds a group to the search
// box, and what a person sees of the box in the desktop window.
import * as Effect from "effect/Effect";
import type { Window } from "./electron.ts";
import { promise } from "./layout-window.ts";
import { homeWithAutomations, launchWithKeys, leftToBrowser } from "./keys-home.ts";
import { scriptOn } from "./pico.ts";
import type { Files } from "./user-plugins.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };

export const sessions = {
  layout: ["01KDVDNA006WS0A7AS7VS1T4S1", "Fix flaky layout test"],
  launch: ["01KDVDNA006WS0A7AS7VS1T4S2", "Draft the launch post"],
  tide: ["01KDVDNA006WS0A7AS7VS1T4S3", "Check the tide tables"],
} as const;

// A user's plugin with a group of two fixed items, listed first, whose first item opens the Settings page.
export const notesPlugin: Files = {
  "package.json": JSON.stringify({
    name: "@me/notes",
    type: "module",
    exports: { ".": "./src/index.ts", "./ui": "./src/ui.ts" },
  }),
  "src/index.ts": `import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";

export default Plugin.define(Plugin.api("me/notes", {}), {
  requires: [UiApi],
  setup: () => Effect.succeed({}),
});
`,
  "src/ui.ts": `import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { ActionName } from "@usepico/kernel-api";
import { matchItems, PaletteSource, PaletteUi } from "@usepico/palette-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const type = "me/notes/notes";

const notes = [
  { id: "sail", label: "Sail plan for Friday", detail: "harbor" },
  { id: "tide", label: "Tide tables to print", detail: "harbor" },
];

export default UiPlugin.define(UiPlugin.api("me/notes", { features: [PaletteSource(type)] }), {
  features: PaletteSource(type).toLayer({
    search: (query) =>
      Stream.succeed(
        matchItems(
          query,
          notes.map((note) => ({
            ...note,
            run: Effect.succeed({ feature: "pico/settings-ui/settings", props: {}, where: "reveal" as const }),
          })),
        ),
      ),
  }),
  hooks: [
    PaletteUi.hooks.sources.on("final", (all) => [
      { type: ActionName.make(type), title: "Notes" },
      ...all,
    ]),
  ],
});
`,
};

export const homeWithSessions = (plugins: Readonly<Record<string, Files>> = {}) =>
  Effect.gen(function* () {
    const made = yield* homeWithAutomations("", plugins);
    const script = yield* scriptOn(made.home.home);
    for (const [id, title] of Object.values(sessions)) {
      yield* script("pico/loop/create", { id, cwd: made.home.dir, model });
      yield* script("pico/workspaces/open", { workspace: made.workspace ?? "", session: id });
      yield* script("pico/titles/set", { session: id, title });
    }
    return made;
  });

export const boxOf = ({ page }: Window) => page.getByRole("dialog", { name: "Search" });

// Launches the window and waits until Mod+K opens the box: the plugins load a moment after the bar, and a key
// pressed before is left to the page. Mod+K toggles the box, so each probe is a key that opens it when a handler
// takes it. The handler takes the key as soon as the binding is known, but the box opens only once it listens,
// so a probe taken before that opens nothing. The helper presses again only after a taken probe left the box
// closed for 5 s, which no late open does, and otherwise waits for the box that probe opens.
export const launchWithBox = (home: string, userData: string) =>
  Effect.tap(launchWithKeys(home, userData), (window) =>
    Effect.gen(function* () {
      for (;;) {
        while (yield* leftToBrowser(window, "k")) yield* Effect.sleep("100 millis");
        const opened = yield* promise(() =>
          boxOf(window)
            .waitFor({ timeout: 5_000 })
            .then(
              () => true,
              () => false,
            ),
        );
        if (opened) break;
      }
      yield* promise(() => window.page.keyboard.press("Escape"));
      return yield* promise(() => boxOf(window).waitFor({ state: "hidden" }));
    }),
  );

export const rowsOf = (window: Window) =>
  promise(() =>
    boxOf(window)
      .getByRole("listbox")
      .evaluate((list) =>
        [...list.children].map((group) => ({
          group: group.firstElementChild?.textContent ?? "",
          rows: [...group.querySelectorAll("[role=option]")].map((row) => ({
            text: row.textContent ?? "",
            selected: row.hasAttribute("data-highlighted"),
          })),
        })),
      ),
  );
