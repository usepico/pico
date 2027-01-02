// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import * as Query from "effect/ui/Query";
import { Daemon, Layout, UiHook, UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, memoryTabs, noEntries, withLines } from "@usepico/ui/testing";
import type { Window } from "happy-dom";
import { KeyHint, KeysBar, KeysNotice } from "./api.ts";
import keysUi from "./ui.ts";

const dom = globalThis as unknown as Window;

const Root = Html.component({
  name: "Root",
  props: Schema.Struct({}),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.div(
      KeysBar.render(h, { key: "keys", props: {}, fallback: () => h.p("Loading") }),
      h.div.attr("data-hints", "").children(
        KeyHint.render(h, {
          key: "go",
          props: { command: "acme/a/go" },
          fallback: () => h.p("Loading"),
        }),
        KeyHint.render(h, {
          key: "new",
          props: { command: "acme/a/new" },
          fallback: () => h.p("Loading"),
        }),
      ),
      KeysNotice.render(h, {
        key: "notice",
        props: { text: "Nothing is open." },
        fallback: () => h.p("Loading"),
      }),
    ),
});

const sidebarsOf = [
  { feature: "acme/a/list", title: "Alpha" },
  { feature: "acme/b/list", title: "Beta" },
];

const command = (
  id: string,
  label: string,
  run: UiPlugin.Ready["run"] = Effect.void,
): UiPlugin.Ready => ({ plugin: id.split("/").slice(0, 2).join("/"), id, label, run });

// Shows the bar over the handlers of the plugins given, the commands loaded and the sidebar chosen.
const show = (
  handlers: ReadonlyArray<UiHook.Handler>,
  commands: ReadonlyArray<UiPlugin.Ready>,
  sidebar: string | null = null,
) =>
  Effect.gen(function* () {
    const shown = yield* SubscriptionRef.make({
      near: [],
      panel: [],
      others: [],
      sidebar: sidebar === null ? null : { feature: sidebar, props: {} },
    });
    const services = Layer.mergeAll(
      Layer.succeed(UiPlugin.Loaded, {
        changes: Stream.succeed({
          handlers: [...keysUi.hooks, ...handlers].map((handler) => ({
            ...handler,
            plugin: "acme/user",
          })),
          commands: [
            ...keysUi.commands.map(({ id, label, run }) => ({
              plugin: "pico/keys-ui",
              id,
              label,
              run: Effect.asVoid(run as Effect.Effect<unknown>),
            })),
            ...commands,
          ],
          sidebars: sidebarsOf,
          tabs: [],
        }),
        openers: Stream.never,
      }),
      memoryTabs(SubscriptionRef.changes(shown)),
      Query.layer(),
      noEntries,
      memoryCopies(),
      memoryDrafts(),
      Layout.toLayer(() => Effect.void),
      Layer.succeed(Daemon, {} as never),
    ).pipe(withLines);
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    const context = (yield* Layer.build(
      keysUi.features.pipe(Layer.provide(services)),
    )) as Context.Context<KeysBar | KeyHint | KeysNotice>;
    yield* BrowserHost.mountEffect(Root, {}, element as never, { head: false }).pipe(
      Effect.provideContext(context),
    );
    yield* settle;
    return { element, shown };
  });

const settle = Effect.repeat(Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")), {
  times: 20,
});

const press = (
  init: ConstructorParameters<typeof dom.KeyboardEvent>[1],
  target: unknown = dom.document.body,
) => {
  const event = new dom.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  (target as { dispatchEvent: (event: unknown) => void }).dispatchEvent(event);
  return event;
};

const bind = (key: string, commandId: string, sidebar?: string) =>
  keysUi.api.hooks.bindings.on("extend", (all) => [
    ...all,
    { key, command: commandId, ...(sidebar === undefined ? {} : { sidebar }) },
  ]);

describe("the keys in the top bar", () => {
  it.effect(
    "runs the command of a bound key once, however long the key is held, and takes every press of it",
    () =>
      Effect.gen(function* () {
        const ran: Array<string> = [];
        yield* show(
          [bind("Mod+G", "acme/a/go")],
          [
            command(
              "acme/a/go",
              "Go",
              Effect.sync(() => void ran.push("go")),
            ),
          ],
        );
        const first = press({ key: "g", ctrlKey: true });
        const held = press({ key: "g", ctrlKey: true, repeat: true });
        yield* settle;
        expect([first.defaultPrevented, held.defaultPrevented, ran]).toStrictEqual([
          true,
          true,
          ["go"],
        ]);
      }),
  );

  it.effect(
    "leaves a key to the page when nothing is bound to it, when its command is not loaded, and when it is bound to another sidebar",
    () =>
      Effect.gen(function* () {
        const ran: Array<string> = [];
        yield* show(
          [
            bind("Mod+G", "acme/gone/go"),
            bind("Mod+H", "acme/a/h", "acme/b/list"),
            bind("Mod+J", "acme/a/j", "acme/a/list"),
          ],
          [
            command(
              "acme/a/h",
              "H",
              Effect.sync(() => void ran.push("h")),
            ),
            command(
              "acme/a/j",
              "J",
              Effect.sync(() => void ran.push("j")),
            ),
          ],
          "acme/a/list",
        );
        const taken = ["g", "h", "q", "j"].map(
          (key) => press({ key, ctrlKey: true }).defaultPrevented,
        );
        yield* settle;
        expect([taken, ran]).toStrictEqual([[false, false, false, true], ["j"]]);
      }),
  );

  it.effect(
    "takes the sidebar that is chosen at the press, also when the window has just chosen it and the bar has not yet caught up",
    () =>
      Effect.gen(function* () {
        const ran: Array<string> = [];
        const { shown } = yield* show(
          [bind("Mod+J", "acme/a/j", "acme/a/list")],
          [
            command(
              "acme/a/j",
              "J",
              Effect.sync(() => void ran.push("j")),
            ),
          ],
        );
        expect(press({ key: "j", ctrlKey: true }).defaultPrevented).toBe(false);
        yield* SubscriptionRef.update(shown, (each) => ({
          ...each,
          sidebar: { feature: "acme/a/list", props: {} },
        }));
        const taken = press({ key: "j", ctrlKey: true }).defaultPrevented;
        yield* settle;
        expect([taken, ran]).toStrictEqual([true, ["j"]]);
      }),
  );

  it.effect(
    "takes a key typed in a field only when it has Mod, and nothing while an input method composes",
    () =>
      Effect.gen(function* () {
        const ran: Array<string> = [];
        const { element } = yield* show(
          [bind("Mod+G", "acme/a/go"), bind("K", "acme/a/k")],
          [
            command(
              "acme/a/go",
              "Go",
              Effect.sync(() => void ran.push("go")),
            ),
            command(
              "acme/a/k",
              "K",
              Effect.sync(() => void ran.push("k")),
            ),
          ],
        );
        const field = dom.document.createElement("textarea");
        element.append(field as never);
        const outcomes = [
          press({ key: "k" }, field).defaultPrevented,
          press({ key: "g", ctrlKey: true }, field).defaultPrevented,
          press({ key: "k" }, dom.document.body).defaultPrevented,
          press({ key: "g", ctrlKey: true, isComposing: true }, field).defaultPrevented,
          press({ key: "g", ctrlKey: true, keyCode: 229 }, field).defaultPrevented,
        ];
        yield* settle;
        expect([outcomes, ran]).toStrictEqual([
          [false, true, true, false, false],
          ["go", "k"],
        ]);
      }),
  );

  it.effect(
    "tells the person why a command could not act, in a status line that goes after three seconds",
    () =>
      Effect.gen(function* () {
        const { element } = yield* show(
          [bind("Mod+G", "acme/a/go")],
          [
            command(
              "acme/a/go",
              "Go",
              Effect.fail(
                new UiPlugin.CommandFailed({ message: "Open an automation to start it." }),
              ),
            ),
          ],
        );
        const status = () => element.querySelector("[role=status]")?.textContent;
        expect(status()).toBe("");
        press({ key: "g", ctrlKey: true });
        yield* settle;
        expect(status()).toBe("Open an automation to start it.");
        yield* TestClock.adjust("3 seconds");
        yield* settle;
        expect(status()).toBe("");
      }),
  );

  it.effect(
    "lists the keys by the sidebar they hold in, the chosen sidebar marked, and leaves out a key whose command is not loaded",
    () =>
      Effect.gen(function* () {
        const { element } = yield* show(
          [
            bind("Mod+N", "acme/a/new", "acme/a/list"),
            bind("Mod+N", "acme/b/new", "acme/b/list"),
            bind("Mod+G", "acme/gone/go"),
          ],
          [
            command("acme/a/new", "New thing"),
            command("acme/b/new", "Start thing"),
            command("pico/ui/toggle-sidebar", "Toggle sidebar"),
          ],
          "acme/b/list",
        );
        press({ key: "/", ctrlKey: true });
        yield* settle;
        const dialog = element.querySelector("dialog");
        expect(dialog?.hasAttribute("open")).toBe(true);
        const sections = [...(dialog?.querySelectorAll("section") ?? [])].map((section) => [
          section.querySelector("h3")?.textContent,
          ...[...section.querySelectorAll("li")].map((row) => row.textContent),
        ]);
        expect(sections).toStrictEqual([
          ["Everywhere", "Toggle sidebarCtrl+B", "Keyboard shortcutsCtrl+/"],
          ["Alpha sidebar", "New thingCtrl+N"],
          ["Beta sidebar showing now", "Start thingCtrl+N"],
        ]);
      }),
  );

  it.effect(
    "opens the list from its button, runs no command while it is open, and closes it on Escape",
    () =>
      Effect.gen(function* () {
        const ran: Array<string> = [];
        const { element } = yield* show(
          [bind("Mod+G", "acme/a/go")],
          [
            command(
              "acme/a/go",
              "Go",
              Effect.sync(() => void ran.push("go")),
            ),
          ],
        );
        const dialog = () => element.querySelector("dialog");
        expect(dialog()?.hasAttribute("open")).toBe(false);
        (element.querySelector("button") as unknown as { click: () => void }).click();
        yield* settle;
        expect(dialog()?.hasAttribute("open")).toBe(true);
        expect(press({ key: "g", ctrlKey: true }, dialog()).defaultPrevented).toBe(false);
        dialog()?.dispatchEvent(new dom.Event("cancel", { cancelable: true }) as never);
        yield* settle;
        expect([dialog()?.hasAttribute("open"), ran]).toStrictEqual([false, []]);
      }),
  );

  it.effect(
    "runs and lists each of two keys bound to one command, and keeps the bar when two commands share a label",
    () =>
      Effect.gen(function* () {
        const ran: Array<string> = [];
        const { element } = yield* show(
          [
            bind("Mod+N", "acme/a/new", "acme/a/list"),
            bind("Mod+Shift+N", "acme/a/new", "acme/a/list"),
            bind("Mod+G", "acme/b/new"),
          ],
          [
            command(
              "acme/a/new",
              "New thing",
              Effect.sync(() => void ran.push("a")),
            ),
            command(
              "acme/b/new",
              "New thing",
              Effect.sync(() => void ran.push("b")),
            ),
          ],
          "acme/a/list",
        );
        press({ key: "n", ctrlKey: true });
        press({ key: "N", ctrlKey: true, shiftKey: true });
        press({ key: "g", ctrlKey: true });
        yield* settle;
        expect(ran).toStrictEqual(["a", "a", "b"]);
        press({ key: "/", ctrlKey: true });
        yield* settle;
        const rows = [...element.querySelectorAll("li")].map((row) => row.textContent);
        expect(rows).toStrictEqual(
          expect.arrayContaining(["New thingCtrl+N", "New thingCtrl+Shift+N", "New thingCtrl+G"]),
        );
      }),
  );

  it.effect("leaves a key an element has already taken to that element", () =>
    Effect.gen(function* () {
      const ran: Array<string> = [];
      const { element } = yield* show(
        [bind("Mod+G", "acme/a/go")],
        [
          command(
            "acme/a/go",
            "Go",
            Effect.sync(() => void ran.push("go")),
          ),
        ],
      );
      const inner = dom.document.createElement("div");
      inner.addEventListener("keydown", (event) => event.preventDefault());
      element.append(inner as never);
      press({ key: "g", ctrlKey: true }, inner);
      yield* settle;
      expect(ran).toStrictEqual([]);
    }),
  );

  it.effect("restarts the three seconds of the status line at a second failure", () =>
    Effect.gen(function* () {
      const { element } = yield* show(
        [bind("Mod+G", "acme/a/go")],
        [
          command(
            "acme/a/go",
            "Go",
            Effect.fail(new UiPlugin.CommandFailed({ message: "Open an automation to start it." })),
          ),
        ],
      );
      const status = () => element.querySelector("[role=status]")?.textContent;
      press({ key: "g", ctrlKey: true });
      yield* settle;
      yield* TestClock.adjust("2 seconds");
      press({ key: "g", ctrlKey: true });
      yield* settle;
      yield* TestClock.adjust("2 seconds");
      yield* settle;
      expect(status()).toBe("Open an automation to start it.");
      yield* TestClock.adjust("1500 millis");
      yield* settle;
      expect(status()).toBe("");
    }),
  );

  it.effect("goes on running keys after a command that died", () =>
    Effect.gen(function* () {
      const ran: Array<string> = [];
      yield* show(
        [bind("Mod+G", "acme/a/die"), bind("Mod+H", "acme/a/go")],
        [
          command("acme/a/die", "Die", Effect.die("broken")),
          command(
            "acme/a/go",
            "Go",
            Effect.sync(() => void ran.push("go")),
          ),
        ],
      );
      press({ key: "g", ctrlKey: true });
      yield* settle;
      press({ key: "h", ctrlKey: true });
      yield* settle;
      expect(ran).toStrictEqual(["go"]);
    }),
  );

  it.effect("opens the list when the show command runs, as Mod+/ does", () =>
    Effect.gen(function* () {
      const { element } = yield* show([], []);
      press({ key: "/", ctrlKey: true });
      yield* settle;
      expect(element.querySelector("dialog")?.hasAttribute("open")).toBe(true);
    }),
  );

  it.effect("titles a button that names a command with the command's label and present key", () =>
    Effect.gen(function* () {
      const { element } = yield* show([bind("Mod+G", "acme/a/go")], [command("acme/a/go", "Go")]);
      const button = dom.document.createElement("button");
      button.dataset["command"] = "acme/a/go";
      const plain = dom.document.createElement("button");
      plain.title = "Plain";
      element.append(button, plain);
      button.dispatchEvent(new dom.Event("pointerover", { bubbles: true }));
      plain.dispatchEvent(new dom.Event("pointerover", { bubbles: true }));
      expect([button.title, plain.title]).toStrictEqual(["Go (Ctrl+G)", "Plain"]);
      button.dataset["command"] = "acme/a/none";
      button.dispatchEvent(new dom.Event("focusin", { bubbles: true }));
      expect(button.hasAttribute("title")).toBe(false);
      const keys = element.querySelector("[data-command]") as unknown as InstanceType<
        typeof dom.HTMLElement
      > | null;
      keys?.dispatchEvent(new dom.Event("pointerover", { bubbles: true }));
      expect(keys?.title).toBe("Keyboard shortcuts (Ctrl+/)");
    }),
  );
});

describe("what other plugins draw of this one", () => {
  it.effect(
    "shows the key that runs a command now, none while it has none, and follows the sidebar chosen",
    () =>
      Effect.gen(function* () {
        const { element, shown } = yield* show(
          [bind("Mod+G", "acme/a/go"), bind("Mod+N", "acme/a/new", "acme/a/list")],
          [command("acme/a/go", "Go"), command("acme/a/new", "New")],
        );
        const keys = () =>
          [...element.querySelectorAll("[data-hints] kbd")].map((each) => each.textContent);
        expect(keys()).toStrictEqual(["Ctrl+G"]);
        yield* SubscriptionRef.update(shown, (each) => ({
          ...each,
          sidebar: { feature: "acme/a/list", props: {} },
        }));
        yield* settle;
        expect(keys()).toStrictEqual(["Ctrl+G", "Ctrl+N"]);
      }),
  );

  it.effect(
    "draws a line it is given in a status line, and the status line stays as the owner keeps it",
    () =>
      Effect.gen(function* () {
        const { element } = yield* show([], []);
        const lines = () =>
          [...element.querySelectorAll("[role=status]")].map((each) => each.textContent);
        yield* TestClock.adjust("10 seconds");
        yield* settle;
        expect(lines()).toStrictEqual(["", "Nothing is open."]);
      }),
  );
});
