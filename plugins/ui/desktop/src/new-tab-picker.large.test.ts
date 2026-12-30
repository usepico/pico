import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, type Window } from "../test/electron.ts";
import {
  launch,
  newSpace,
  panel,
  panels,
  promise,
  settled,
  spaces,
} from "../test/layout-window.ts";
import { focused, mod, press } from "../test/keys-home.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";
import { readFile, writeFile } from "@usepico/ui-page/testing";
import { panel as pluginPanel, written } from "../test/user-plugins.ts";

// A plugin of the user's that answers the + and Mod+T. Its component in the bar listens for the requests
// with NewTabRequests, as a plugin's component would, and keeps each in globalThis.demo.asked. With demo.modal set
// the component shows a modal dialog on a request, and a pick in it closes it and then opens a Note tab with
// where "reveal" in the Panel that asked, or runs the opener New session for it.
// demo.open and demo.run open a tab, or run an opener, for the Panel a test names.
const uiOf = (hook: string) => `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import { Layout, NewTab, NewTabRequests, PanelId, UiPlugin } from "@usepico/ui/client";

const demo: Record<string, any> = { asked: [], modal: false, listening: 0 };
Reflect.set(globalThis, "demo", demo);

class Panel extends Feature.Service<Panel>()("me/demo/panel", { props: Schema.Struct({}) }) {}
class Box extends Feature.Service<Box>()("me/demo/box", { props: Schema.Struct({}) }) {}

const PanelView = Html.component({
  name: "Panel",
  props: Panel.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.section.attr("aria-label", "demo").children(h.p("demo works")),
});

class Note extends Feature.Service<Note>()("me/demo/note", { props: Schema.Struct({}) }) {}
class Page extends Feature.Service<Page>()("me/demo/page", { props: Schema.Struct({}) }) {}

const noteView = (name: string, props: typeof Note.props) => Html.component({
  name,
  props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.section.children(h.input.attrs({ type: "text", "aria-label": "Note", "data-autofocus": "" })),
});

const NoteView = noteView("Note", Note.props);
const PageView = noteView("Page", Page.props);

const Message = UiSchema.TaggedEnum({
  Asked: { panel: PanelId },
  Picked: { what: Schema.String },
  Closed: {},
  Ran: { what: Schema.String, panel: PanelId },
});

class Go extends Command.Service<Go>()("me/demo/Go", {
  args: { what: Schema.String, panel: PanelId },
  success: Message,
}) {}

const go = Go.toLayer(
  Effect.gen(function* () {
    const { openers } = yield* UiPlugin.Loaded;
    return ({ what, panel }) =>
      Effect.as(
        what === "session"
          ? Effect.flatMap(Stream.runHead(openers), (head) =>
              head._tag === "Some"
                ? (head.value.find((each) => each.label === "New session")?.run(panel) ?? Effect.void)
                : Effect.void,
            )
          : Effect.void,
        Message.Ran({ what, panel }),
      );
  }),
);

const BoxView = Html.component({
  name: "Box",
  props: Box.props,
  model: Schema.Struct({
    open: Schema.Boolean,
    picked: Schema.NullOr(Schema.String),
    panel: Schema.NullOr(PanelId),
  }),
  message: Message,
}).make({
  init: () => ({ open: false, picked: null, panel: null }),
  update: {
    Asked: ($, { panel }) => (demo.modal ? $.evolve({ open: () => true, panel: () => panel }) : $.model),
    Picked: ($, { what }) => $.evolve({ open: () => false, picked: () => what }),
    Closed: ($) => {
      const { picked, panel } = $.model;
      const next = $.evolve({ open: () => false, picked: () => null });
      return picked === null || panel === null ? next : next.run(Go.make({ what: picked, panel }));
    },
    Ran: ($, { what, panel }) =>
      what === "page"
        ? $.run(Layout.make({ feature: "me/demo/page", props: {}, where: "reveal", into: panel }))
        : $.model,
  },
  subscriptions: () => [
    Subscription.make(
      "requests",
      Stream.unwrap(
        Effect.gen(function* () {
          const requests = yield* NewTabRequests;
          const layout = yield* Layout;
          demo.open = (args: any) => Effect.runPromise(layout(args) as Effect.Effect<unknown>);
          const { openers } = yield* UiPlugin.Loaded;
          demo.run = (label: string, panel: any) =>
            Effect.runPromise(
              Effect.flatMap(Stream.runHead(openers), (head) =>
                head._tag === "Some"
                  ? (head.value.find((each) => each.label === label)?.run(panel) ?? Effect.void)
                  : Effect.void,
              ),
            );
          demo.listening += 1;
          return requests("me/demo/box").pipe(
            Stream.tap((request) => Effect.sync(() => void demo.asked.push(request))),
            Stream.ensuring(Effect.sync(() => void (demo.listening -= 1))),
            Stream.map(({ panel }) => Message.Asked({ panel })),
          );
        }),
      ),
    ),
  ],
  view: (h, model) =>
    h.div.children(
      h.dialog
        .modal(model.open)
        .attr("data-command", "pico/ui/open-tab")
        .on("close", Message.Closed())
        .children(
          h.input.attrs({ type: "text", "aria-label": "Pick" }),
          h.button.attr("type", "button").on("click", Message.Picked({ what: "page" })).children("Page"),
          h.button.attr("type", "button").on("click", Message.Picked({ what: "session" })).children("Session"),
        ),
    ),
}).pipe(Component.provide(go));

export default UiPlugin.define(UiPlugin.api("me/demo", { features: [Panel, Box, Note, Page] }), {
  features: Layer.mergeAll(Panel.toLayer(PanelView), Box.toLayer(BoxView), Note.toLayer(NoteView), Page.toLayer(PageView)),
  tabs: [Panel, Note, Page],
  bar: [Box],
  hooks: [NewTab.on("final", ${hook})],
});
`;

const demoFiles = (hook: string) => ({ ...pluginPanel("demo"), "src/ui.ts": uiOf(hook) });

type Request = { panel: string; at: Record<string, number> };

const asked = ({ page }: Window) =>
  promise(() =>
    page.evaluate((): ReadonlyArray<Request> => Reflect.get(globalThis, "demo")?.asked ?? []),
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

const dropdownRows = ({ page }: Window) =>
  promise(() => page.locator(".pico-menu:popover-open").getByRole("menuitem").allInnerTexts());

const open = (window: Window, feature: string, where: string, into?: string) =>
  demo(
    window,
    `await demo.open({ feature: "me/${feature}/panel", props: {}, where: "${where}"${into === undefined ? "" : `, into: ${JSON.stringify(into)}`} });`,
  );

const sizes = (window: Window) =>
  Effect.map(panels(window), (shown) => shown.map((each) => each.join()));

const plus = (window: Window, n: number) =>
  promise(() => panel(window, n).getByRole("button", { name: "Open a tab" }).click());

const loadedDemo = (window: Window) =>
  settled(
    promise(() => window.page.evaluate(() => typeof Reflect.get(globalThis, "demo"))),
    (type) => type === "object",
  );

// How many components listen now; the page reloads when a plugin leaves, and then none does.
const listeners = ({ page }: Window) =>
  promise(() =>
    page.evaluate((): number => Reflect.get(globalThis, "demo")?.listening ?? 0).catch(() => 0),
  );

// Whether the focus is inside Panel n, on a tab's title or in its content.
const focusInPanel = (window: Window, n: number) =>
  promise(() => panel(window, n).evaluate((group) => group.contains(document.activeElement)));

// What has the focus now: its tag and label, whether it is the field a test marked as old, and the number of
// the Panel that holds it.
type Focus = { tag: string; label: string | null; old: boolean; panel: number };

const active = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() => {
      const element = document.activeElement;
      const groups = [
        ...document.querySelectorAll(
          ".pico-space-dock:not([hidden]) .dv-groupview:not(.dv-edge-group)",
        ),
      ];
      return {
        tag: element?.tagName ?? "none",
        label: element?.getAttribute("aria-label") ?? null,
        old: element instanceof HTMLElement && element.dataset.old === "1",
        panel:
          element === null || element.closest("dialog") !== null
            ? -1
            : groups.findIndex((group) => {
                const box = group.getBoundingClientRect();
                const at = element.getBoundingClientRect();
                const x = at.x + at.width / 2;
                const y = at.y + at.height / 2;
                return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
              }),
      };
    }),
  );

const noteField = ({ page }: Window) => page.locator('input[aria-label="Note"]:visible').last();

const dialogRow = ({ page }: Window, name: string) =>
  promise(() => page.locator("dialog[open]").getByRole("button", { name }).click());

const homeWith = (hook: string, more: Record<string, ReturnType<typeof pluginPanel>> = {}) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith();
    yield* written(home.home, "demo", demoFiles(hook));
    for (const [name, files] of Object.entries({
      other: pluginPanel("other"),
      third: pluginPanel("third"),
      ...more,
    }))
      yield* written(home.home, name, files);
    return home;
  });

// PICO_CPU_THROTTLE=4 slows the page's CPU four times, to run these tests as a slow computer would.
const throttled = ({ page }: Window) =>
  promise(async () => {
    const rate = Number(process.env.PICO_CPU_THROTTLE ?? "1");
    if (rate <= 1) return;
    const session = await page.context().newCDPSession(page);
    await session.send("Emulation.setCPUThrottlingRate", { rate });
  });

// Waits until the focus is where `want` says, and checks that it stays there for half a second.
const lands = (window: Window, want: (now: Focus) => boolean) =>
  Effect.gen(function* () {
    const there = yield* settled(active(window), want, "15 seconds");
    yield* promise(() => window.page.waitForTimeout(500));
    expect(yield* active(window)).toStrictEqual(there);
    return there;
  });

const started = (home: Effect.Success<ReturnType<typeof homeWith>>) =>
  Effect.gen(function* () {
    yield* startDaemon(home);
    const window = yield* launch(home.home, yield* tempDir);
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* throttled(window);
    return window;
  });

const openButton = (window: Window) =>
  promise(() => panel(window, 0).getByRole("button", { name: "Open…" }).click());

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "4 minutes",
})("a plugin that answers the + of a Panel and Mod+T", (it) => {
  it.effect(
    "gets one request for the Panel asked, from the + and from Open… in an empty Panel, with its box, opens a tab in that Panel and not the one in use, shows a tab that is open already in any Space, and opens in the Panel in use when its Panel is gone",
    () =>
      Effect.gen(function* () {
        const window = yield* started(yield* homeWith('() => "me/demo/box"'));
        yield* loadedDemo(window);
        yield* settled(listeners(window), (n) => n === 1);

        yield* openButton(window);
        yield* settled(asked(window), (all) => all.length === 1);
        expect(yield* dropdownShown(window)).toBe(0);
        expect(yield* panels(window)).toStrictEqual([[]]);
        const first = (yield* asked(window))[0]?.panel ?? "";
        yield* plus(window, 0);
        yield* settled(asked(window), (all) => all.length === 2);
        expect((yield* asked(window))[1]?.panel).toBe(first);
        expect(yield* dropdownShown(window)).toBe(0);

        yield* open(window, "other", "reveal", first);
        yield* open(window, "demo", "beside");
        yield* settled(panels(window), (shown) => shown.length === 2);

        yield* plus(window, 1);
        yield* settled(asked(window), (all) => all.length === 3);
        expect(yield* dropdownShown(window)).toBe(0);
        const right = (yield* asked(window))[2];
        expect(right?.panel).not.toBe(first);
        const box = yield* boxOf(window, 1);
        for (const key of ["left", "top", "width", "height"] as const)
          expect(Math.abs((right?.at[key] ?? 0) - (box[key] ?? 0))).toBeLessThanOrEqual(1);
        expect(yield* sizes(window)).toStrictEqual(["me/other/panel *", "me/demo/panel *"]);

        yield* promise(() => panel(window, 0).getByRole("tab").first().click());
        yield* press(window, mod("t"));
        yield* settled(asked(window), (all) => all.length === 4);
        expect((yield* asked(window))[3]?.panel).toBe(first);
        expect(yield* dropdownShown(window)).toBe(0);

        yield* open(window, "third", "reveal", right?.panel);
        yield* settled(panels(window), (shown) => shown[1]?.length === 2);
        expect(yield* sizes(window)).toStrictEqual([
          "me/other/panel *",
          "me/demo/panel,me/third/panel *",
        ]);
        expect(yield* focusInPanel(window, 1)).toBe(true);

        yield* open(window, "third", "reveal", first);
        yield* newSpace(window);
        yield* open(window, "third", "reveal", first);
        yield* settled(spaces(window), (shown) => shown.some((each) => each.includes("*")));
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
        yield* open(window, "demo", "tab", right?.panel);
        yield* settled(panels(window), (shown) => shown[0]?.length === 2);
        expect(yield* sizes(window)).toStrictEqual(["me/other/panel,me/demo/panel *"]);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "runs the opener New session for a Panel as that Panel's dropdown does, with the focus where the dropdown leaves it, and takes a second Mod+T while its modal dialog is open",
    () =>
      Effect.gen(function* () {
        const dropdown = yield* started(yield* homeWith("() => null"));
        yield* plus(dropdown, 0);
        yield* promise(() =>
          dropdown.page.getByRole("menuitem", { name: "New session", exact: true }).click(),
        );
        yield* settled(panels(dropdown), (shown) => shown[0]?.[0] === "New session *");
        const wanted = yield* settled(focused(dropdown), (now) => now !== null);

        const window = yield* started(yield* homeWith('() => "me/demo/box"'));
        yield* loadedDemo(window);
        yield* settled(listeners(window), (n) => n === 1);
        yield* plus(window, 0);
        yield* settled(asked(window), (all) => all.length === 1);
        yield* open(window, "other", "reveal", (yield* asked(window))[0]?.panel);
        yield* open(window, "demo", "beside");
        yield* settled(panels(window), (shown) => shown.length === 2);
        yield* plus(window, 0);
        yield* settled(asked(window), (all) => all.length === 2);
        yield* demo(window, "await demo.run('New session', demo.asked[1].panel);");
        yield* settled(panels(window), (shown) => shown[0]?.length === 2);
        expect((yield* panels(window))[0]?.[1]).toBe("New session *");
        expect((yield* panels(window))[1]).toStrictEqual(["me/demo/panel *"]);
        expect(yield* settled(focused(window), (now) => now === wanted)).toBe(wanted);

        yield* demo(window, "demo.modal = true;");
        yield* press(window, mod("t"));
        yield* settled(asked(window), (all) => all.length === 3);
        yield* promise(() => window.page.locator("dialog[open]").waitFor());
        yield* press(window, mod("t"));
        yield* settled(asked(window), (all) => all.length === 4);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "shows the dropdown, with the rows it has with no such plugin, for the + and Mod+T and Open… when the hook is null, names an id nobody listens for, or throws, and when the plugin is not loaded",
    () =>
      Effect.gen(function* () {
        const rowsAt = (window: Window) =>
          Effect.gen(function* () {
            const rows: Array<ReadonlyArray<string>> = [];
            for (const entrance of ["open", "plus", "key"] as const) {
              if (entrance === "open") yield* openButton(window);
              else if (entrance === "plus") yield* plus(window, 0);
              else yield* press(window, mod("t"));
              yield* settled(dropdownShown(window), (n) => n === 1);
              rows.push(yield* dropdownRows(window));
              yield* press(window, "Escape");
              yield* settled(dropdownShown(window), (n) => n === 0);
            }
            return rows;
          });
        const rows = [
          "New session",
          "me/demo/panel",
          "me/demo/note",
          "me/demo/page",
          "me/other/panel",
          "me/third/panel",
          "Automations",
          "Phones",
          "Settings",
          "Plugins",
          "Sessions",
        ];
        for (const hook of [
          "() => null",
          '() => "me/nobody/box"',
          '() => { throw new Error("no hook today"); }',
        ]) {
          const window = yield* started(yield* homeWith(hook));
          yield* loadedDemo(window);
          yield* settled(listeners(window), (n) => n === 1);
          const shown = yield* rowsAt(window);
          expect(shown[0]).toStrictEqual(shown[1]);
          expect(shown[1]).toStrictEqual(shown[2]);
          expect(shown[0]).toStrictEqual(rows);
          expect(yield* asked(window)).toStrictEqual([]);
        }
        const failing = yield* homeWith("() => null", {
          namer: pluginPanel("namer", {
            imports: 'import { NewTab } from "@usepico/ui/client";',
            contributes: 'hooks: [NewTab.on("final", () => "me/demo/box")],',
          }),
        });
        yield* written(failing.home, "demo", {
          "src/ui.ts": 'throw new Error("this plugin does not load");',
        });
        const window = yield* started(failing);
        const [, plain] = yield* rowsAt(window);
        expect(plain).not.toContain("me/demo/panel");
        expect([...(plain ?? [])].sort()).toStrictEqual(
          [...rows.filter((row) => !row.startsWith("me/demo/")), "me/namer/panel"].sort(),
        );
        expect(yield* asked(window)).toStrictEqual([]);
      }).pipe(Effect.scoped),
    420_000,
  );

  it.effect(
    "leaves the focus in the new tab when a pick in the modal dialog opens a page with where reveal, and in the message field when it runs New session, from a field of the Panel in use",
    () =>
      Effect.gen(function* () {
        const window = yield* started(yield* homeWith('() => "me/demo/box"'));
        yield* loadedDemo(window);
        yield* settled(listeners(window), (n) => n === 1);
        yield* demo(
          window,
          'await demo.open({ feature: "me/demo/note", props: {}, where: "tab" }); demo.modal = true;',
        );
        yield* settled(panels(window), (shown) => shown[0]?.length === 1);
        yield* promise(async () => {
          await noteField(window).click();
          await noteField(window).evaluate((field) => void (field.dataset.old = "1"));
          await window.page.keyboard.type("half a thought");
        });
        expect(yield* active(window)).toStrictEqual({
          tag: "INPUT",
          label: "Note",
          old: true,
          panel: 0,
        });

        yield* press(window, mod("t"));
        yield* settled(asked(window), (all) => all.length === 1);
        yield* promise(() => window.page.locator("dialog[open]").waitFor());
        expect(yield* settled(active(window), (now) => now.label === "Pick")).toStrictEqual({
          tag: "INPUT",
          label: "Pick",
          old: false,
          panel: -1,
        });

        yield* dialogRow(window, "Page");
        yield* settled(panels(window), (shown) => shown[0]?.length === 2);
        const afterPage = yield* lands(window, (now) => now.tag === "INPUT" && !now.old);
        const [first, second] = (yield* panels(window))[0] ?? [];
        expect([first?.endsWith("*"), second?.endsWith("*")]).toStrictEqual([false, true]);
        expect(afterPage).toStrictEqual({ tag: "INPUT", label: "Note", old: false, panel: 0 });
        expect(yield* promise(() => noteField(window).inputValue())).toBe("");

        yield* promise(() => noteField(window).click());
        yield* press(window, mod("t"));
        yield* settled(asked(window), (all) => all.length === 2);
        yield* promise(() => window.page.locator("dialog[open]").waitFor());
        yield* dialogRow(window, "Session");
        yield* settled(panels(window), (shown) => shown[0]?.length === 3);
        const afterSession = yield* lands(window, (now) => now.tag === "TEXTAREA");
        expect((yield* panels(window))[0]?.[2]).toBe("New session *");
        expect(afterSession).toStrictEqual({
          tag: "TEXTAREA",
          label: "Message",
          old: false,
          panel: 0,
        });
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "shows the dropdown again once the plugin is turned off while the window is open",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith('() => "me/demo/box"');
        const daemon = yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* loadedDemo(window);
        yield* settled(listeners(window), (n) => n === 1);
        yield* plus(window, 0);
        yield* settled(asked(window), (all) => all.length === 1);
        expect(yield* dropdownShown(window)).toBe(0);

        yield* daemon.stop;
        const file = `${home.home}/user/pico.toml`;
        yield* writeFile(file, `${yield* readFile(file)}[plugins."@me/demo"]\nenabled = false\n`);
        yield* startDaemon(home);
        yield* settled(listeners(window), (n) => n === 0);
        yield* plus(window, 0);
        yield* settled(dropdownShown(window), (n) => n === 1);
      }).pipe(Effect.scoped),
    240_000,
  );
});
