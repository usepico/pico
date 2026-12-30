import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, type Window } from "../test/electron.ts";
import { launch, newSpace, panel, panels, promise, settled } from "../test/layout-window.ts";
import { mod, press } from "../test/keys-home.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";
import { panel as pluginPanel, written } from "../test/user-plugins.ts";

// A plugin of the user's that answers the + and Mod+T with a picker. It keeps each request in
// globalThis.demo.asked, and opens a tab, or runs an opener, for the Panel a test names.
const imports = `import * as Stream from "effect/Stream";
import { Layout, NewTab } from "@usepico/ui/client";
const demo: {
  asked: Array<unknown>;
  modal: boolean;
  open?: (args: any) => Promise<unknown>;
  run?: (label: string, panel: any) => Promise<unknown>;
} = { asked: [], modal: false };
Reflect.set(globalThis, "demo", demo);`;

const contributes = (hook: string) => `
  hooks: [NewTab.on("final", ${hook})],
  pickers: [
    {
      id: "me/demo/box",
      open: (request) =>
        Effect.gen(function* () {
          const layout = yield* Layout;
          const { openers } = yield* UiPlugin.Loaded;
          demo.asked.push(request);
          demo.open = (args) => Effect.runPromise(layout(args) as Effect.Effect<unknown>);
          demo.run = (label, panel) =>
            Effect.runPromise(
              Effect.flatMap(Stream.runHead(openers), (head) =>
                head._tag === "Some"
                  ? (head.value.find((each) => each.label === label)?.run(panel) ?? Effect.void)
                  : Effect.void,
              ),
            );
          if (demo.modal && document.querySelector("dialog[open]") === null) {
            const dialog = document.createElement("dialog");
            dialog.dataset.command = "pico/ui/open-tab";
            dialog.textContent = "Pick something";
            document.body.append(dialog);
            dialog.showModal();
          }
        }),
    },
  ],`;

const demoWith = (hook: string, extra = "") =>
  pluginPanel("demo", { imports: `${imports}${extra}`, contributes: contributes(hook) });

const asked = ({ page }: Window) =>
  promise(() =>
    page.evaluate((): ReadonlyArray<{ panel: string; at: Record<string, number> }> => {
      const found: { asked: Array<{ panel: string; at: Record<string, number> }> } | undefined =
        Reflect.get(globalThis, "demo");
      return found?.asked ?? [];
    }),
  );

const demo = ({ page }: Window, call: string) =>
  promise(() => page.evaluate(`(async () => { const demo = globalThis.demo; ${call} })()`));

const boxOf = (window: Window, n: number) =>
  promise(() =>
    panel(window, n).evaluate((element) => {
      const { left, top, width, height } = element.getBoundingClientRect();
      return { left, top, width, height };
    }),
  );

const dropdownShown = ({ page }: Window) =>
  promise(() => page.locator(".pico-menu:popover-open").count());

const closeDropdown = ({ page }: Window) => promise(() => page.keyboard.press("Escape"));

const open = (window: Window, feature: string, where: string, into: string) =>
  demo(
    window,
    `await demo.open({ feature: "me/${feature}/panel", props: {}, where: "${where}"${into === "" ? "" : `, into: ${into}`} });`,
  );

const sizes = (window: Window) =>
  Effect.map(panels(window), (shown) => shown.map((each) => each.join()));

const plus = (window: Window, n: number) =>
  promise(() => panel(window, n).getByRole("button", { name: "Open a tab" }).click());

const loadedDemo = (window: Window) =>
  Effect.tapCause(
    settled(
      promise(() => window.page.evaluate(() => typeof Reflect.get(globalThis, "demo"))),
      (type) => type === "object",
    ),
    () =>
      Effect.gen(function* () {
        yield* plus(window, 0);
        console.log("PROBE", yield* promise(() => window.page.locator(".pico-menu").innerText()));
      }),
  );

const homeWith = (hook: string, more: Record<string, ReturnType<typeof pluginPanel>> = {}) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith();
    yield* written(home.home, "demo", demoWith(hook));
    for (const [name, files] of Object.entries({
      other: pluginPanel("other"),
      third: pluginPanel("third"),
      ...more,
    }))
      yield* written(home.home, name, files);
    return home;
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "4 minutes",
})("a plugin that answers the + of a Panel and Mod+T", (it) => {
  it.effect(
    "gets one request for the Panel asked with its box, opens a tab in that Panel and not the one in use, shows a tab that is open already in any Space, and opens in the Panel in use when its Panel is gone",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith('() => "me/demo/box"');
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* loadedDemo(window);

        yield* plus(window, 0);
        yield* settled(asked(window), (all) => all.length === 1);
        expect(yield* dropdownShown(window)).toBe(0);
        expect(yield* panels(window)).toStrictEqual([[]]);
        const first = (yield* asked(window))[0]?.panel ?? "";
        expect(first).toMatch(/^space-\d+\/\d+$/u);
        yield* open(window, "other", "reveal", "demo.asked[0].panel");
        yield* open(window, "demo", "beside", "");
        yield* settled(panels(window), (shown) => shown.length === 2);

        yield* plus(window, 1);
        yield* settled(asked(window), (all) => all.length === 2);
        expect(yield* dropdownShown(window)).toBe(0);
        const right = (yield* asked(window))[1];
        expect(right?.panel).not.toBe(first);
        const box = yield* boxOf(window, 1);
        for (const key of ["left", "top", "width", "height"] as const)
          expect(Math.abs((right?.at[key] ?? 0) - (box[key] ?? 0))).toBeLessThanOrEqual(1);
        expect(yield* sizes(window)).toStrictEqual(["me/other/panel *", "me/demo/panel *"]);

        yield* promise(() => panel(window, 0).getByRole("tab").first().click());
        yield* press(window, mod("t"));
        yield* settled(asked(window), (all) => all.length === 3);
        expect((yield* asked(window))[2]?.panel).toBe(first);
        expect(yield* dropdownShown(window)).toBe(0);

        yield* open(window, "third", "reveal", "demo.asked[1].panel");
        yield* settled(panels(window), (shown) => shown[1]?.length === 2);
        expect(yield* sizes(window)).toStrictEqual([
          "me/other/panel *",
          "me/demo/panel,me/third/panel *",
        ]);

        yield* open(window, "third", "reveal", "demo.asked[0].panel");
        yield* newSpace(window);
        yield* open(window, "third", "reveal", "demo.asked[0].panel");
        yield* settled(
          promise(() => window.page.locator(".pico-space-dock:not([hidden])").count()),
          (n) => n === 1,
        );
        yield* settled(panels(window), (shown) => shown.length === 2);
        expect(yield* sizes(window)).toStrictEqual([
          "me/other/panel *",
          "me/demo/panel,me/third/panel *",
        ]);

        yield* promise(() =>
          panel(window, 1).getByRole("button", { name: "Close Panel" }).dispatchEvent("click"),
        );
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* loadedDemo(window);
        yield* open(window, "demo", "tab", "demo.asked[1].panel");
        yield* settled(panels(window), (shown) => shown[0]?.length === 2);
        expect(yield* sizes(window)).toStrictEqual(["me/other/panel,me/demo/panel *"]);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "runs the opener New session for a Panel as that Panel's dropdown does, and takes a second Mod+T while its modal dialog is open",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith('() => "me/demo/box"');
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* loadedDemo(window);
        yield* plus(window, 0);
        yield* settled(asked(window), (all) => all.length === 1);
        yield* open(window, "other", "reveal", "demo.asked[0].panel");
        yield* open(window, "demo", "beside", "");
        yield* settled(panels(window), (shown) => shown.length === 2);
        yield* plus(window, 0);
        yield* settled(asked(window), (all) => all.length === 2);
        yield* demo(window, "await demo.run('New session', demo.asked[1].panel);");
        yield* settled(panels(window), (shown) => shown[0]?.length === 2);
        expect((yield* panels(window))[0]?.[1]).toBe("New session *");
        expect((yield* panels(window))[1]).toStrictEqual(["me/demo/panel *"]);

        yield* demo(window, "demo.modal = true;");
        yield* press(window, mod("t"));
        yield* settled(asked(window), (all) => all.length === 3);
        yield* press(window, mod("t"));
        yield* settled(asked(window), (all) => all.length === 4);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "shows the dropdown for a hook that names an id nobody offers or that throws",
    () =>
      Effect.gen(function* () {
        for (const hook of [
          '() => "me/nobody/box"',
          '() => { throw new Error("no picker today"); }',
        ]) {
          const home = yield* homeWith(hook);
          yield* startDaemon(home);
          const window = yield* launch(home.home, yield* tempDir);
          yield* settled(panels(window), (shown) => shown.length === 1);
          yield* loadedDemo(window);
          yield* plus(window, 0);
          yield* settled(dropdownShown(window), (n) => n === 1);
          expect(yield* asked(window)).toStrictEqual([]);
        }
      }).pipe(Effect.scoped),
    240_000,
  );
});
