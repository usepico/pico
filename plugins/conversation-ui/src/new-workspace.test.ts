// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as QueryPersistence from "effect/ui/QueryPersistence";
import { settled } from "@usepico/composer-ui/testing";
import { s1 } from "@usepico/conversation-ui/testing";
import { Daemon, type DaemonFailed, Drafts, type FolderDialog } from "@usepico/ui/client";
import { memoryDrafts } from "@usepico/ui/testing";
import { Workspace } from "@usepico/workspaces/api";
import type { Element as DomElement, HTMLInputElement, Window } from "happy-dom";
import { clickText, daemonDouble, press, show } from "../test/conversation.ts";

const workspace = (n: number, name: string) =>
  Schema.decodeSync(Workspace)({
    id: `01KDVDNA006WS0A7AS7VS1W0W${n}`,
    name,
    projects: [],
    archived: false,
  });
const [demo, shop] = [workspace(1, "demo"), workspace(2, "shop")];

const dom = globalThis as unknown as Window;

// The form for a new workspace, opened from the menu of the page of s1, which has a draft in demo, or as
// the tree does, with no page open, and what pico was asked to create. pico answers each
// creation with the next of answers, and has sent the list listed, or none yet.
const form = (
  answers: ReadonlyArray<typeof shop.id | DaemonFailed>,
  dialog: FolderDialog | null = null,
  from: "menu" | "tree" = "menu",
  listed: ReadonlyArray<Workspace> | null = [demo],
) =>
  Effect.gen(function* () {
    const double = yield* daemonDouble;
    const workspaces = yield* SubscriptionRef.make(listed);
    const created: Array<unknown> = [];
    const left = [...answers];
    const daemon = Daemon.of({
      call: ((action: { readonly name: string }, input: never) => {
        if (action.name !== "pico/workspaces/create")
          return double.daemon.call(action as never, input);
        created.push(input);
        const answer = left.shift();
        if (answer === undefined) return Effect.die("no answer is left");
        return typeof answer === "string" ? Effect.succeed({ id: answer }) : Effect.fail(answer);
      }) as never,
      subscribe: ((action: { readonly name: string }) =>
        action.name === "pico/workspaces/watch"
          ? SubscriptionRef.changes(workspaces).pipe(Stream.filter(Predicate.isNotNull))
          : Stream.never) as never,
    });
    const context = yield* Layer.build(memoryDrafts());
    const drafts = Context.get(context, Drafts);
    if (from === "menu") yield* drafts.begin(s1, demo.id);
    const { element, opened, showForm, openPage } = yield* show(
      { ...double, daemon },
      from === "menu" ? s1 : null,
      [],
      [],
      Layer.succeedContext(context),
      dialog,
    );
    const heading = () => element.querySelector("h2")?.textContent;
    if (from === "menu") {
      yield* settled(() => heading() === "What should we do in demo?");
      press(element, '[aria-haspopup="menu"]');
      yield* settled(() => element.querySelector('[role="menu"][data-open]') !== null);
      press(element, '[role="menuitem"]');
    } else yield* showForm;
    const open = () => element.querySelector('[role="dialog"]');
    yield* settled(() => open() !== null);
    const field = (label: string) => {
      const [found] = [...element.querySelectorAll("label")].filter(
        ({ textContent }) => textContent === label,
      );
      return element.querySelector(`[id="${found?.getAttribute("for")}"]`) as HTMLInputElement;
    };
    return {
      element,
      created,
      drafts,
      workspaces,
      opened,
      heading,
      openPage: openPage(s1),
      open,
      order: () =>
        [...(open()?.querySelectorAll("label, button") ?? [])].map(
          ({ textContent }) => textContent,
        ),
      fields: () => [field("Folder (optional)").value, field("Name").value],
      type: (label: "Folder (optional)" | "Name", text: string) => {
        const input = field(label);
        input.value = text;
        input.dispatchEvent(new dom.InputEvent("input", { bubbles: true }));
      },
      alerts: () =>
        [...(open()?.querySelectorAll('[role="alert"]') ?? [])].map(
          ({ textContent }) => textContent,
        ),
      buttons: () =>
        [...(open()?.querySelectorAll("button") ?? [])].map(({ textContent }) => textContent),
      create: () => submit(open()),
    };
  });

const submit = (dialog: DomElement | null) =>
  dialog
    ?.querySelector("form")
    ?.dispatchEvent(new dom.Event("submit", { bubbles: true, cancelable: true }));

const escape = (element: DomElement, selector: string) =>
  element
    .querySelector(selector)
    ?.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

const answering = (...answers: ReadonlyArray<Effect.Effect<string | null, string>>) => {
  const left = [...answers];
  return { choose: Effect.suspend(() => left.shift() ?? Effect.die("no answer is left")) };
};

describe("the form for a new workspace", () => {
  it.effect(
    "without a folder dialog, as on the phone, takes a typed path alone, and its workspace gets the draft and the focus, before pico's list has it and until a list of pico leaves it out",
    () =>
      Effect.gen(function* () {
        const window = yield* form([shop.id]);
        const { element, created, drafts, workspaces, opened, heading, open } = window;
        expect(window.buttons()).toStrictEqual(["Cancel", "Create"]);
        window.type("Folder (optional)", " /a/shop/ ");
        yield* settled(() => window.fields()[1] === "shop");
        expect(window.fields()).toStrictEqual([" /a/shop/ ", "shop"]);
        window.create();
        yield* settled(() => opened.length > 0);
        expect(open()).toBeNull();
        expect(created).toStrictEqual([{ name: "shop", projects: ["/a/shop/"] }]);
        expect((yield* drafts.of(s1)).start?.workspace).toBe(shop.id);
        expect(opened).toStrictEqual([
          {
            feature: "pico/conversation-ui/conversation",
            props: { session: s1 },
            where: "replace",
          },
        ]);
        yield* settled(() => heading() === "What should we do in shop?");
        expect(heading()).toBe("What should we do in shop?");
        expect(element.textContent).toContain("/a/shop/");

        yield* SubscriptionRef.set(workspaces, [workspace(3, "site")]);
        yield* settled(() => heading() === "What should we do?");
        expect(heading()).toBe("What should we do?");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fills in the folder of the dialog as it is, and names the workspace after it until the user edits the name",
    () =>
      Effect.gen(function* () {
        const window = yield* form(
          [shop.id],
          answering(
            Effect.succeed("/a/demo"),
            Effect.succeed(null),
            Effect.fail("no GTK portal"),
            Effect.succeed("/a/shop "),
          ),
        );
        const { element, fields, alerts, created } = window;
        const choose = (check: () => boolean) =>
          Effect.andThen(
            Effect.sync(() => clickText(element, "Choose folder…")),
            settled(check),
          );
        yield* choose(() => fields()[0] !== "");
        expect(fields()).toStrictEqual(["/a/demo", "demo"]);
        yield* choose(() => false);
        expect([fields(), alerts()]).toStrictEqual([["/a/demo", "demo"], []]);
        yield* choose(() => alerts().length > 0);
        expect([fields(), alerts()]).toStrictEqual([
          ["/a/demo", "demo"],
          ["The folder dialog could not open: no GTK portal. Type the path instead."],
        ]);
        window.type("Name", "My site");
        yield* choose(() => fields()[0] === "/a/shop ");
        expect([fields(), alerts()]).toStrictEqual([["/a/shop ", "My site"], []]);
        window.create();
        yield* settled(() => created.length > 0);
        expect(created).toStrictEqual([{ name: "My site", projects: ["/a/shop "] }]);
      }).pipe(Effect.scoped),
  );

  it.effect("asks for the name first, then the optional folder, then the buttons", () =>
    Effect.gen(function* () {
      const window = yield* form([], answering());
      expect(window.order()).toStrictEqual([
        "Name",
        "Folder (optional)",
        "Choose folder…",
        "Cancel",
        "Create",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "names the workspace after the folder again once an empty name meets another folder, typed or chosen, and leaves a name that was cleared with the folder in place empty",
    () =>
      Effect.gen(function* () {
        const window = yield* form(
          [shop.id],
          answering(Effect.succeed("/Users/me/app"), Effect.succeed("/Users/me/site")),
        );
        const { element, fields, created } = window;
        const choose = (check: () => boolean) =>
          Effect.andThen(
            Effect.sync(() => clickText(element, "Choose folder…")),
            settled(check),
          );
        window.type("Name", "harbor");
        yield* choose(() => fields()[0] !== "");
        expect(fields()).toStrictEqual(["/Users/me/app", "harbor"]);
        window.type("Name", "");
        yield* settled(() => false);
        expect(fields()).toStrictEqual(["/Users/me/app", ""]);
        yield* choose(() => fields()[0] === "/Users/me/site");
        expect(fields()).toStrictEqual(["/Users/me/site", "site"]);
        window.type("Name", "");
        window.type("Folder (optional)", "/Users/me/ap");
        yield* settled(() => fields()[1] !== "");
        expect(fields()).toStrictEqual(["/Users/me/ap", "ap"]);
        window.type("Folder (optional)", "/Users/me/app");
        yield* settled(() => fields()[1] === "app");
        expect(fields()).toStrictEqual(["/Users/me/app", "app"]);
        window.type("Name", "  ");
        window.type("Folder (optional)", "/Users/me/app");
        yield* settled(() => false);
        expect(fields()).toStrictEqual(["/Users/me/app", "  "]);
        window.type("Name", "");
        window.type("Folder (optional)", "/Users/me/app");
        window.type("Name", "harbor");
        window.create();
        yield* settled(() => created.length > 0);
        expect(created).toStrictEqual([{ name: "harbor", projects: ["/Users/me/app"] }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "names the workspace after the last folder of a Windows path, split on either slash, and splits a POSIX path only on /",
    () =>
      Effect.gen(function* () {
        const window = yield* form([]);
        const nameFor = (folder: string) =>
          Effect.gen(function* () {
            window.type("Name", "");
            window.type("Folder (optional)", folder);
            yield* settled(() => window.fields()[1] !== "");
            return window.fields()[1];
          });
        expect(yield* nameFor("C:\\Users\\me\\demo")).toBe("demo");
        expect(yield* nameFor("D:/work/site/")).toBe("site");
        expect(yield* nameFor("\\\\server\\share\\app")).toBe("app");
        expect(yield* nameFor("/a/b\\c")).toBe("b\\c");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "names each wrong field and asks pico for nothing, and takes a name without a folder",
    () =>
      Effect.gen(function* () {
        const window = yield* form([shop.id]);
        const { alerts, created } = window;
        for (const folder of ["demo", "~/demo", "./demo", "C:demo"]) {
          window.type("Folder (optional)", folder);
          window.type("Name", "demo");
          window.create();
          yield* settled(() => alerts().length > 0);
          expect(alerts()).toStrictEqual([
            "Enter the full path, such as /Users/me/app or C:\\Users\\me\\app.",
          ]);
          window.type("Folder (optional)", "/a");
          yield* settled(() => alerts().length === 0);
        }
        window.type("Name", "  ");
        window.create();
        yield* settled(() => alerts().length > 0);
        expect(alerts()).toStrictEqual(["Enter a name."]);
        expect(created).toStrictEqual([]);
        window.type("Folder (optional)", "");
        window.type("Name", "notes");
        window.create();
        yield* settled(() => created.length > 0);
        expect(created).toStrictEqual([{ name: "notes", projects: [] }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "tells apart that pico refused, that it was not reached and that it may have made the workspace, keeps what was typed each time, and tries again only when asked",
    () =>
      Effect.gen(function* () {
        const window = yield* form([
          { _tag: "Failed", message: "the disk is full" },
          { _tag: "Offline", reason: "pico/server stopped" },
          { _tag: "Offline", reason: "lost the connection to pico/server", mayHaveRun: true },
          { _tag: "Failed", message: "timed out after 5s", mayHaveRun: true },
        ]);
        const { alerts, created, fields, drafts } = window;
        window.type("Folder (optional)", "/a/shop");
        const maybe =
          "pico did not answer, so the workspace may or may not have been created. Look for it in the list of workspaces before you create it again.";
        for (const why of [
          "The workspace could not be created: the disk is full",
          "pico is not reachable, so nothing was created: pico/server stopped. Try again once it is running.",
          maybe,
          maybe,
        ]) {
          const before = created.length;
          window.create();
          yield* settled(() => created.length > before && alerts().length > 0);
          yield* settled(() => false);
          expect([alerts(), fields(), created.length]).toStrictEqual([
            [why],
            ["/a/shop", "shop"],
            before + 1,
          ]);
        }
        clickText(window.element, "Cancel");
        yield* settled(() => window.open() === null);
        expect(window.open()).toBeNull();
        expect((yield* drafts.of(s1)).start?.workspace).toBe(demo.id);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "opens only once its menu is gone, unless Escape comes first, and the menu does not open again on the way to it or while it is there",
    () =>
      Effect.gen(function* () {
        const { element, open } = yield* form([]);
        const button = '[aria-haspopup="menu"]';
        const menu = () => element.querySelector('[role="menu"][data-open]');
        let opened = false;
        const watch = new dom.MutationObserver(() => {
          opened ||= menu() !== null;
        });
        watch.observe(element, { subtree: true, childList: true, attributes: true });
        press(element, button);
        yield* settled(() => false);
        watch.disconnect();
        expect([opened, menu()]).toStrictEqual([false, null]);
        clickText(element, "Cancel");
        yield* settled(() => open() === null);

        const pick = Effect.gen(function* () {
          press(element, button);
          yield* settled(() => menu() !== null);
          press(element, '[role="menuitem"]');
        });
        for (const focused of ['[role="menuitem"]', button]) {
          yield* pick;
          escape(element, focused);
          yield* settled(() => false);
          expect([open(), menu()]).toStrictEqual([null, null]);
        }
        yield* pick;
        press(element, button);
        yield* settled(() => open() !== null);
        expect(open()).not.toBeNull();
        expect(menu()).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the workspace it made as the list of pico that came before the answer has it",
    () =>
      Effect.gen(function* () {
        const window = yield* form([shop.id]);
        yield* SubscriptionRef.set(window.workspaces, [demo, { ...shop, name: "website" }]);
        window.type("Name", "shop");
        window.create();
        yield* settled(() => window.heading() !== "What should we do in demo?");
        yield* settled(() => false);
        expect(window.heading()).toBe("What should we do in website?");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the workspaces that the device kept while pico has sent no list yet, and adds the one it made to pico's first",
    () =>
      Effect.gen(function* () {
        yield* form([]).pipe(Effect.scoped);
        const { element, type, create, workspaces, opened, heading } = yield* form(
          [shop.id],
          null,
          "menu",
          null,
        );
        const choices = Effect.gen(function* () {
          press(element, '[aria-haspopup="menu"]');
          yield* settled(() => element.querySelector('[role="menu"][data-open]') !== null);
          return [...element.querySelectorAll('[role="menuitemradio"]')].map(
            ({ textContent }) => textContent,
          );
        });
        type("Name", "shop");
        create();
        yield* settled(() => opened.length > 0);
        expect(yield* choices).toStrictEqual(["demo", "No workspace"]);
        yield* SubscriptionRef.set(workspaces, [demo]);
        yield* settled(() => heading() === "What should we do in shop?");
        expect(heading()).toBe("What should we do in shop?");
      }).pipe(
        Effect.scoped,
        Effect.provide(
          Layer.provide(
            QueryPersistence.layerKvs({ prefix: "device", maxAge: "1 day" }),
            KeyValueStore.layerMemory,
          ),
        ),
      ),
  );

  it.effect(
    "gives a page that opens in its workspace the name, though pico's list does not have it yet",
    () =>
      Effect.gen(function* () {
        const window = yield* form([shop.id], null, "tree");
        window.type("Name", "shop");
        window.create();
        yield* settled(() => window.element.textContent?.includes("ended with Created") === true);
        yield* window.openPage;
        yield* window.drafts.begin(s1, shop.id);
        yield* settled(() => window.heading() === "What should we do in shop?");
        expect(window.heading()).toBe("What should we do in shop?");
      }).pipe(Effect.scoped),
  );
});
