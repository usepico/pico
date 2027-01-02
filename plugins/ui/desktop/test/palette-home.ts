// A home with the workspace harbor, three titled sessions, and a user's plugin that adds a group to the search
// box, and what a person sees of the box in the desktop window.
import * as Effect from "effect/Effect";
import type { Window } from "./electron.ts";
import { promise } from "./layout-window.ts";
import { homeWithAutomations, launchWithKeys, leftToBrowser } from "./keys-home.ts";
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

type Made = Effect.Success<ReturnType<typeof homeWithAutomations>>;

const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
let issued = 0;

// A session id for a home that tests share. Each is greater than the one before, as the ids of sessions made one after
// the other are, so that the sidebar and the search box list a test's own sessions first.
export const newSessionId = () => {
  const digits = Array.from(
    { length: 5 },
    (_, at) => crockford[Math.floor(++issued / 32 ** (4 - at)) % 32],
  );
  return `01KDVDNA006WS0A7AS7VS${digits.join("")}`;
};

// A workspace of the test's own in a home that tests share, as the sidebar folds a workspace's sessions after five.
export const ownWorkspace = <A extends Pick<Made, "home" | "script">>(made: A) => {
  const name = `harbor ${++issued}`;
  return Effect.map(
    made.script("pico/workspaces/create", { name, projects: [`${made.home.dir}/${name}`] }),
    (created) => ({ ...made, workspace: (created as { readonly id: string }).id }),
  );
};

// Creates the sessions, titled and opened in the workspace of the home, oldest first.
export const addSessions = (
  made: Pick<Made, "home" | "script" | "workspace">,
  list: ReadonlyArray<readonly [id: string, title: string]>,
) =>
  Effect.gen(function* () {
    for (const [id, title] of list) {
      yield* made.script("pico/loop/create", { id, cwd: made.home.dir, model });
      yield* made.script("pico/workspaces/open", { workspace: made.workspace ?? "", session: id });
      yield* made.script("pico/titles/set", { session: id, title });
    }
  });

export const homeWithSessions = (plugins: Readonly<Record<string, Files>> = {}) =>
  Effect.gen(function* () {
    const made = yield* homeWithAutomations("", plugins);
    yield* addSessions(made, Object.values(sessions));
    return made;
  });

export const boxOf = ({ page }: Window) => page.getByRole("dialog", { name: "Search" });

// Mod+K toggles, so the helper presses it once: after the closed box is mounted, whose `opens` subscription starts
// within a few ms, and once a handler takes the key. Then it waits as long as the box needs to open.
export const launchWithBox = (home: string, userData: string) =>
  Effect.tap(launchWithKeys(home, userData), (window) =>
    Effect.gen(function* () {
      yield* promise(() =>
        window.page
          .locator('dialog[data-command="pico/palette-ui/open"]')
          .waitFor({ state: "attached" }),
      );
      while (yield* leftToBrowser(window, "k")) yield* Effect.sleep("100 millis");
      yield* promise(() => boxOf(window).waitFor());
      yield* promise(() => window.page.keyboard.press("Escape"));
      return yield* promise(() => boxOf(window).waitFor({ state: "hidden" }));
    }),
  );

export const rowsOf = (window: Window) =>
  promise(() =>
    boxOf(window)
      .getByRole("listbox")
      .evaluate((list) =>
        [...list.children].map((group) => {
          const heading = group.querySelector('[data-testid="palette-ui/group-heading"]');
          if (heading === null) throw new Error("a group of the box has no heading");
          return {
            group: heading.textContent ?? "",
            rows: [...group.querySelectorAll("[role=option]")].map((row) => ({
              text: row.textContent ?? "",
              selected: row.hasAttribute("data-highlighted"),
            })),
          };
        }),
      ),
  );
