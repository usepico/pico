// A home with a workspace and two automations of a user's plugin, and what a person sees of the keyboard
// shortcuts in the desktop window.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Window } from "./electron.ts";
import type { Locator } from "playwright";
import { launch, onlyPanel, openFromMenu, panels, promise, tabIn } from "./layout-window.ts";
import {
  FirstParty,
  type PluginList,
  picoHomeWith,
  type Shared,
  scriptOn,
  sharedHome,
  startDaemon,
} from "./pico.ts";
import { type Files, panel, written } from "./user-plugins.ts";

export const nightly = "me/nightly/nightly-tests";
export const release = "me/nightly/release";
export const cleanup = "me/nightly/cleanup";

// cleanup declares no payload, nightly-tests one optional property, and release needs a tag.
const automations: Files = {
  "package.json": JSON.stringify({
    name: "@me/nightly",
    type: "module",
    exports: { ".": "./src/index.ts" },
  }),
  "src/index.ts": `import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Activity from "effect/workflow/Activity";
import * as Workflow from "effect/workflow/Workflow";
import { Automation, AutomationApi } from "@usepico/automation/api";
import { Plugin } from "@usepico/kernel-api";

const Tests = Workflow.make("${nightly}", {
  payload: { branch: Schema.optionalKey(Schema.String) },
  idempotencyKey: () => "tests",
});
const Release = Workflow.make("${release}", {
  payload: { tag: Schema.String },
  idempotencyKey: ({ tag }) => tag,
});
const Cleanup = Workflow.make("${cleanup}", { payload: {}, idempotencyKey: () => "cleanup" });
const nap = (name: string) => Activity.make({ name, execute: Effect.sleep("60 seconds") });

export default Plugin.define(Plugin.api("me/nightly", {}), {
  requires: [AutomationApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Automation.define(Tests, () => nap("run the tests"), { description: "Runs the tests." });
      yield* Automation.define(Release, () => nap("cut the release"), { description: "Cuts a release." });
      yield* Automation.define(Cleanup, () => nap("clear the caches"), { description: "Clears the caches." });
      return {};
    }),
});
`,
};

// A user's UI plugin that changes the bindings with handler, a function of the bindings so far.
export const keysPlugin = (name: string, stage: "extend" | "final", handler: string) =>
  panel(name, {
    imports: 'import { KeysUi } from "@usepico/keys-ui/api";',
    contributes: `hooks: [KeysUi.hooks.bindings.on("${stage}", ${handler})],`,
  });

export const homeWithAutomations = (
  extraToml = "",
  plugins: Readonly<Record<string, Files>> = {},
  withWorkspace = true,
  only?: PluginList,
) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(extraToml, only);
    yield* written(home.home, "nightly", automations);
    for (const [folder, files] of Object.entries(plugins)) yield* written(home.home, folder, files);
    const daemon = yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    if (!withWorkspace) return { home, daemon, script };
    const created = yield* script("pico/workspaces/create", {
      name: "harbor",
      projects: [`${home.dir}/harbor`],
    });
    return { home, daemon, script, workspace: (created as { readonly id: string }).id };
  });

// The home that tests of one file share when none needs a plugin or a restart of its own: the daemon starts when
// the first of them asks for `Harbor.home`, and each test adds the sessions it uses, with ids and words of its own.
export class Harbor extends Context.Service<
  Harbor,
  Shared<Effect.Success<ReturnType<typeof homeWithAutomations>>>
>()("test/Harbor") {
  // Brings the release along, as a test that asks for the home needs it too. `only` is picoHomeWith's list.
  static readonly layerWith = (only?: PluginList) =>
    sharedHome(Harbor, homeWithAutomations("", {}, true, only)).pipe(
      Layer.provideMerge(FirstParty.layer),
    );

  static readonly layer = Harbor.layerWith();

  static readonly home = Effect.flatMap(Harbor, ({ home }) => home);
}

export const press = ({ page }: Window, key: string) => promise(() => page.keyboard.press(key));

// Presses a key that is meant to close the window: Playwright rejects the press when the window closes
// before it has the answer to the key's release. Any other failure still fails.
export const pressToClose = ({ page }: Window, key: string) =>
  promise(() =>
    page.keyboard
      .press(key)
      .catch((error: unknown) =>
        error instanceof Error &&
        error.message.includes("Target page, context or browser has been closed")
          ? undefined
          : Promise.reject(error),
      ),
  );

export const mod = (key: string) => `ControlOrMeta+${key}`;

export const keysList = ({ page }: Window) =>
  page.getByRole("dialog", { name: "Keyboard shortcuts" });

export const keysButton = ({ page }: Window) =>
  page.getByRole("button", { name: "Keyboard shortcuts" });

// Launches the window and waits for the keyboard button: the shortcuts listen from the moment the bar is
// mounted, and a key pressed before is left to the page.
export const launchWithKeys = (
  home: string,
  userData: string,
  options: { readonly hidden?: boolean } = {},
) =>
  Effect.tap(launch(home, userData, options), (window) =>
    promise(() => keysButton(window).waitFor()),
  );

// The groups of the list, each as its heading and its rows.
export const groupsIn = (window: Window) =>
  promise(() =>
    keysList(window)
      .locator("section")
      .evaluateAll((groups) =>
        groups.map((group) => [
          group.querySelector("h3")?.textContent ?? "",
          ...[...group.querySelectorAll("li")].map((row) => row.textContent ?? ""),
        ]),
      ),
  );

// How many executions of the automation pico has.
export const startedOf = (
  script: (action: string, input: Record<string, string>) => Effect.Effect<unknown>,
  automation: string,
) =>
  Effect.map(
    script("pico/automation/list", { automation }),
    (list) => (list as ReadonlyArray<unknown>).length,
  );

// Whether the page left a press of the key, with Mod held, to the browser: no handler of it called preventDefault.
export const leftToBrowser = ({ page }: Window, key: string) =>
  promise(() =>
    page.evaluate((each) => {
      const mac = navigator.platform.startsWith("Mac");
      const event = new KeyboardEvent("keydown", {
        key: each,
        ctrlKey: !mac,
        metaKey: mac,
        bubbles: true,
        cancelable: true,
      });
      document.body.dispatchEvent(event);
      return !event.defaultPrevented;
    }, key),
  );

export const plus = (window: Window, group: Locator = onlyPanel(window)) =>
  group.getByRole("button", { name: "Open a tab" });

// The text of each element that shows a notice of keys-ui. There are two, hidden and empty while none shows.
export const noticeTexts = ({ page }: Window) =>
  promise(async () => {
    const texts = await page.getByTestId("keys-ui/notice").allTextContents();
    if (texts.length === 0) throw new Error("the window draws no element for keys-ui notices");
    return texts;
  });

export const openTab = (window: Window, entry: string, group?: Locator) =>
  openFromMenu(window, entry, undefined, group);

// What has the focus, by its tag, or by role=textbox for the message field, and its label.
export const focused = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() => {
      const active = document.activeElement;
      return active === null
        ? null
        : `${active.getAttribute("role") === "textbox" ? "textbox" : active.tagName.toLowerCase()} ${active.getAttribute("aria-label") ?? ""}`.trim();
    }),
  );

export const show = (window: Window) =>
  Effect.map(panels(window), (shown) => shown.map((tabs) => tabs.join(", ")).join(" | "));

export const message = ({ page }: Window) => page.getByRole("textbox", { name: "Message" });

export const tabHeader = tabIn;

// A row of the shortcut list written with Ctrl as another system writes it: a Mac has Command for Mod
// and ⌃⇥ for Ctrl+Tab.
export const writtenHere = (row: string) =>
  process.platform === "darwin"
    ? row
        .replace("Ctrl+Shift+Tab", "⌃⇧⇥")
        .replace("Ctrl+Tab", "⌃⇥")
        .replace(/Ctrl\+Shift\+(.)/u, "⇧⌘$1")
        .replace("Ctrl+", "⌘")
    : row;
