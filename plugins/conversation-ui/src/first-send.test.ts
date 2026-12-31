// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import {
  fieldText,
  messageField,
  pressEnter,
  settled,
  typeInto,
} from "@usepico/composer-ui/testing";
import { s1 } from "@usepico/conversation-ui/testing";
import { SessionId } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed, Drafts } from "@usepico/ui/client";
import { memoryDrafts } from "@usepico/ui/testing";
import { Workspace } from "@usepico/workspaces/api";
import type { Element as DomElement, HTMLInputElement, Window } from "happy-dom";
import { daemonDouble, press, show } from "../test/conversation.ts";

const dom = globalThis as unknown as Window;
const s2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T2");
const fable = { provider: "acme", model: "fable" };

const workspace = (n: number, name: string) =>
  Schema.decodeSync(Workspace)({
    id: `01KDVDNA006WS0A7AS7VS1W0W${n}`,
    name,
    projects: [`/tmp/${name}`],
    archived: false,
  });
const [harbor, relay] = [workspace(1, "harbor"), workspace(2, "relay")];

// The page of s1, a draft without a workspace and with a model, over a pico that lists the workspaces given,
// makes the one it is asked to create, and records the calls of a first send in order.
const firstPage = (
  listed: ReadonlyArray<Workspace>,
  options: {
    readonly model?: boolean;
    readonly creation?: DaemonFailed;
    readonly unknown?: boolean;
    readonly listing?: DaemonFailed;
  } = {},
) =>
  Effect.gen(function* () {
    const double = yield* daemonDouble;
    const workspaces = yield* SubscriptionRef.make(listed);
    const known = yield* SubscriptionRef.make(options.unknown !== true);
    const calls: Array<string> = [];
    const created: Array<unknown> = [];
    const opened: Array<string> = [];
    const daemon = Daemon.of({
      call: ((action: { readonly name: string }, input: { readonly workspace?: string }) => {
        calls.push(action.name.replace("pico/", ""));
        if (action.name === "pico/workspaces/create") {
          created.push(input);
          if (options.creation !== undefined) return Effect.fail(options.creation);
          return Effect.as(
            SubscriptionRef.update(workspaces, (list) => [...list, harbor]),
            { id: harbor.id },
          );
        }
        if (action.name === "pico/workspaces/open") {
          opened.push(String(input.workspace));
          return Effect.succeed({ _tag: "Opened", cwd: "/tmp/work" });
        }
        if (action.name === "pico/loop/create") return Effect.succeed({ _tag: "Created" });
        return double.daemon.call(action as never, input as never);
      }) as never,
      subscribe: ((action: { readonly name: string }) =>
        action.name === "pico/workspaces/watch"
          ? options.listing !== undefined
            ? SubscriptionRef.changes(known).pipe(
                Stream.filter((now) => now),
                Stream.flatMap(() => Stream.fail(options.listing as DaemonFailed)),
              )
            : SubscriptionRef.changes(known).pipe(
                Stream.filter((now) => now),
                Stream.flatMap(() => SubscriptionRef.changes(workspaces)),
              )
          : Stream.never) as never,
    });
    const context = yield* Layer.build(memoryDrafts());
    const drafts = Context.get(context, Drafts);
    if (options.model !== false) yield* drafts.chose(fable);
    yield* drafts.begin(s1, null);
    const shown = yield* show({ ...double, daemon }, s1, [], [], Layer.succeedContext(context));
    yield* settled(() => messageField(shown.element) !== null);
    const field = messageField(shown.element);
    if (field === null) return yield* Effect.die("no message field");
    const label = (text: string) => {
      const [found] = [...shown.element.querySelectorAll("label")].filter(
        ({ textContent }) => textContent === text,
      );
      return shown.element.querySelector(
        `[id="${found?.getAttribute("for")}"]`,
      ) as HTMLInputElement;
    };
    const form = () =>
      [...shown.element.querySelectorAll('[role="dialog"]')].find(
        (dialog) => dialog.querySelector("form") !== null,
      ) ?? null;
    const menu = () => shown.element.querySelector('[role="menu"][data-open]');
    let menuShown = false;
    const watcher = new dom.MutationObserver(() => {
      menuShown ||= menu() !== null;
    });
    watcher.observe(shown.element as never, { subtree: true, childList: true, attributes: true });
    yield* Effect.addFinalizer(() => Effect.sync(() => watcher.disconnect()));
    return {
      ...shown,
      ...double,
      drafts,
      workspaces,
      known,
      calls,
      created,
      opened,
      field,
      form,
      menu,
      menuEverShown: () => menuShown,
      status: () => shown.element.querySelector('[role="status"]')?.textContent ?? null,
      heading: () => shown.element.querySelector("h2")?.textContent,
      type: (text: string) => typeInto(field, text),
      send: () => pressEnter(field, {}),
      name: (text: string) => {
        const input = label("Name");
        input.value = text;
        input.dispatchEvent(new dom.InputEvent("input", { bubbles: true }));
      },
      create: () =>
        form()
          ?.querySelector("form")
          ?.dispatchEvent(new dom.Event("submit", { bubbles: true, cancelable: true })),
      alerts: () =>
        [...(form()?.querySelectorAll('[role="alert"]') ?? [])].map(
          ({ textContent }) => textContent,
        ),
      sentMessages: () => double.sent.map(({ session, text }) => ({ session, text })),
    };
  });

const cancel = (form: DomElement | null) =>
  [...(form?.querySelectorAll("button") ?? [])]
    .find((button) => button.textContent === "Cancel")
    ?.click();

const menuItems = (element: DomElement) =>
  [...element.querySelectorAll('[role="menu"][data-open] [role^="menuitem"], [role="separator"]')]
    .map((item) => `${item.getAttribute("role")} ${item.textContent}`)
    .map((line) => line.trim());

describe("the first send from a page without a workspace", () => {
  it.effect(
    "opens the menu with No workspace and New workspace… when none exists, keeps the text in the field, and sends it once the workspace is made, however often Enter was pressed",
    () =>
      Effect.gen(function* () {
        const page = yield* firstPage([]);
        yield* settled(() => page.heading() === "What should we do?");
        expect(page.element.querySelector('[aria-haspopup="menu"]')?.textContent).toBe(
          "Choose a workspace",
        );
        page.type("Read the README");
        page.send();
        page.send();
        yield* settled(() => page.menu() !== null);
        expect(menuItems(page.element)).toStrictEqual([
          "menuitemradio No workspace",
          "menuitem New workspace…",
        ]);
        expect([page.form(), page.calls]).toStrictEqual([null, []]);
        expect(fieldText(page.field)).toBe("Read the README");
        expect((yield* page.drafts.of(s1)).messages).toStrictEqual([]);
        press(page.element, '[role="menuitem"]');
        yield* settled(() => page.form() !== null);
        page.name("harbor");
        page.create();
        yield* settled(() => page.sentMessages().length > 0);
        yield* settled(() => false);
        expect(page.created).toStrictEqual([{ name: "harbor", projects: [] }]);
        expect(page.calls).toStrictEqual([
          "workspaces/create",
          "workspaces/open",
          "loop/create",
          "loop/send",
        ]);
        expect(page.opened).toStrictEqual([harbor.id]);
        expect(page.sentMessages()).toStrictEqual([{ session: s1, text: "Read the README" }]);
        expect(page.form()).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends to no workspace when No workspace is picked: pico/workspaces/open gets null, the heading stays plain and the chip says so",
    () =>
      Effect.gen(function* () {
        const page = yield* firstPage([]);
        page.type("Read the README");
        page.send();
        yield* settled(() => page.menu() !== null);
        press(page.element, `[role="menuitemradio"][data-menu-item="none"]`);
        yield* settled(() => page.sentMessages().length > 0);
        yield* settled(() => false);
        expect(page.calls).toStrictEqual(["workspaces/open", "loop/create", "loop/send"]);
        expect(page.opened).toStrictEqual(["null"]);
        expect(page.sentMessages()).toStrictEqual([{ session: s1, text: "Read the README" }]);
        expect(page.created).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "marks No workspace in the menu once chosen, names it on the chip and in the label read aloud, and does not send without a send",
    () =>
      Effect.gen(function* () {
        const page = yield* firstPage([harbor]);
        yield* page.drafts.update(s1, (draft) => ({
          ...draft,
          start: draft.start === null ? null : { ...draft.start, workspace: "none" },
        }));
        const chip = () => page.element.querySelector('[aria-haspopup="menu"]');
        yield* settled(() => chip()?.textContent === "No workspace");
        expect(chip()?.getAttribute("aria-label")).toBe("Workspace: No workspace");
        expect(page.heading()).toBe("What should we do?");
        press(page.element, '[aria-haspopup="menu"]');
        yield* settled(() => page.menu() !== null);
        expect(
          [...page.element.querySelectorAll('[role="menuitemradio"]')].map(
            (item) => `${item.textContent} ${item.getAttribute("aria-checked")}`,
          ),
        ).toStrictEqual(["harbor false", "No workspace true"]);
        expect(page.calls).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends nothing when the form is cancelled, keeps the text and the images, and asks again at the next send",
    () =>
      Effect.gen(function* () {
        const page = yield* firstPage([]);
        page.type("Read the README");
        yield* page.drafts.attach(s1, [new File(["bytes"], "shot.png", { type: "image/png" })]);
        page.send();
        yield* settled(() => page.menu() !== null);
        press(page.element, '[role="menuitem"]');
        yield* settled(() => page.form() !== null);
        cancel(page.form());
        yield* settled(() => page.form() === null);
        yield* settled(() => false);
        expect(page.calls).toStrictEqual([]);
        expect(fieldText(page.field)).toBe("Read the README");
        expect((yield* page.drafts.of(s1)).images).toHaveLength(1);
        page.send();
        yield* settled(() => page.menu() !== null);
        press(page.element, '[role="menuitem"]');
        yield* settled(() => page.form() !== null);
        expect(page.form()).not.toBeNull();
        cancel(page.form());
        yield* settled(() => page.form() === null);
        yield* settled(() => false);
        expect(page.calls).toStrictEqual([]);
        expect(fieldText(page.field)).toBe("Read the README");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "asks again when the composer is shown anew with its count of asks at the start, though the page still holds the answer to the first",
    () =>
      Effect.gen(function* () {
        const page = yield* firstPage([]);
        page.type("Read the README");
        page.send();
        yield* settled(() => page.menu() !== null);
        press(page.element, '[role="menuitem"]');
        yield* settled(() => page.form() !== null);
        cancel(page.form());
        yield* settled(() => page.form() === null);
        yield* page.drafts.discard(s1);
        yield* settled(() => messageField(page.element) === null);
        yield* page.drafts.restore(s1);
        yield* settled(() => messageField(page.element) !== null);
        const field = messageField(page.element);
        if (field === null) return yield* Effect.die("no message field");
        pressEnter(field, {});
        yield* settled(() => page.menu() !== null);
        expect([page.menu() === null, page.calls]).toStrictEqual([false, []]);
      }).pipe(Effect.scoped),
  );

  it.effect("shows the problem of a creation that failed and keeps the text", () =>
    Effect.gen(function* () {
      const page = yield* firstPage([], {
        creation: { _tag: "Offline", reason: "pico/server stopped" },
      });
      page.type("Read the README");
      page.send();
      yield* settled(() => page.menu() !== null);
      press(page.element, '[role="menuitem"]');
      yield* settled(() => page.form() !== null);
      page.name("harbor");
      page.create();
      yield* settled(() => page.alerts().length > 0);
      expect(page.alerts()).toStrictEqual([
        "pico is not reachable, so nothing was created: pico/server stopped. Try again once it is running.",
      ]);
      expect(fieldText(page.field)).toBe("Read the README");
      expect(page.sentMessages()).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "opens the menu of workspaces when some exist, sends once to the one picked, and sends nothing when the menu closes first, also if a workspace is picked by hand after that",
    () =>
      Effect.gen(function* () {
        const page = yield* firstPage([harbor, relay]);
        yield* settled(() => page.heading() === "What should we do?");
        page.type("Read the README");
        page.send();
        yield* settled(() => page.menu() !== null);
        expect(page.form()).toBeNull();
        page.element
          .querySelector('[aria-haspopup="menu"]')
          ?.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        yield* settled(() => page.menu() === null);
        yield* settled(() => false);
        expect(page.calls).toStrictEqual([]);
        press(page.element, '[aria-haspopup="menu"]');
        yield* settled(() => page.menu() !== null);
        press(page.element, `[role="menuitemradio"][data-menu-item="${harbor.id}"]`);
        yield* settled(() => page.heading() === "What should we do in harbor?");
        yield* settled(() => false);
        expect(page.calls).toStrictEqual([]);
        expect((yield* page.drafts.of(s1)).start?.workspace).toBe(harbor.id);

        yield* page.drafts.update(s1, (draft) => ({
          ...draft,
          start: draft.start === null ? null : { ...draft.start, workspace: null },
        }));
        yield* settled(() => page.heading() === "What should we do?");
        page.send();
        yield* settled(() => page.menu() !== null);
        press(page.element, `[role="menuitemradio"][data-menu-item="${relay.id}"]`);
        yield* settled(() => page.sentMessages().length > 0);
        yield* settled(() => false);
        expect(page.opened).toStrictEqual([relay.id]);
        expect(page.sentMessages()).toStrictEqual([{ session: s1, text: "Read the README" }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends nothing when the menu closes after the draft got a workspace from elsewhere",
    () =>
      Effect.gen(function* () {
        const page = yield* firstPage([harbor, relay]);
        yield* settled(() => page.heading() === "What should we do?");
        page.type("Read the README");
        page.send();
        yield* settled(() => page.menu() !== null);
        yield* page.drafts.update(s1, (draft) => ({
          ...draft,
          start: draft.start === null ? null : { ...draft.start, workspace: relay.id },
        }));
        yield* settled(() => page.heading() === "What should we do in relay?");
        page.element
          .querySelector('[aria-haspopup="menu"]')
          ?.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        yield* settled(() => page.menu() === null);
        yield* settled(() => false);
        expect([page.calls, fieldText(page.field)]).toStrictEqual([[], "Read the README"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends nothing when Escape closes the menu while New workspace… is on its way, and does not open the menu again",
    () =>
      Effect.gen(function* () {
        const page = yield* firstPage([harbor, relay]);
        yield* settled(() => page.heading() === "What should we do?");
        page.type("Read the README");
        page.send();
        yield* settled(() => page.menu() !== null);
        press(page.element, '[role="menuitem"]');
        page.element
          .querySelector('[aria-haspopup="menu"]')
          ?.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        yield* settled(() => page.menu() === null);
        yield* settled(() => false);
        expect([page.form(), page.menu()]).toStrictEqual([null, null]);
        press(page.element, '[aria-haspopup="menu"]');
        yield* settled(() => page.menu() !== null);
        press(page.element, `[role="menuitemradio"][data-menu-item="${relay.id}"]`);
        yield* settled(() => page.heading() === "What should we do in relay?");
        yield* settled(() => false);
        expect([page.calls, fieldText(page.field)]).toStrictEqual([[], "Read the README"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not take a list that failed for an empty one: it opens neither the form nor the menu, says why and keeps the text",
    () =>
      Effect.gen(function* () {
        const page = yield* firstPage([], {
          listing: { _tag: "Offline", reason: "pico/server stopped" },
        });
        page.type("Read the README");
        page.send();
        yield* settled(() => page.element.querySelector('[role="alert"]') !== null);
        yield* settled(() => false);
        expect([page.form(), page.menu(), page.calls]).toStrictEqual([null, null, []]);
        expect(page.element.querySelector('[role="alert"]')?.textContent).toBe(
          "The workspaces could not be loaded: pico/server stopped",
        );
        expect(fieldText(page.field)).toBe("Read the README");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "opens the form from the menu's New workspace…, sends to the workspace it makes, and sends nothing when that form is cancelled, also for a workspace picked by hand after that",
    () =>
      Effect.gen(function* () {
        const page = yield* firstPage([relay]);
        page.type("Read the README");
        page.send();
        yield* settled(() => page.menu() !== null);
        press(page.element, '[role="menuitem"]');
        yield* settled(() => page.form() !== null);
        expect(page.menu()).toBeNull();
        cancel(page.form());
        yield* settled(() => page.form() === null);
        yield* settled(() => false);
        expect([page.menu(), page.calls]).toStrictEqual([null, []]);
        press(page.element, '[aria-haspopup="menu"]');
        yield* settled(() => page.menu() !== null);
        press(page.element, `[role="menuitemradio"][data-menu-item="${relay.id}"]`);
        yield* settled(() => page.heading() === "What should we do in relay?");
        yield* settled(() => false);
        expect(page.calls).toStrictEqual([]);

        yield* page.drafts.update(s1, (draft) => ({
          ...draft,
          start: draft.start === null ? null : { ...draft.start, workspace: null },
        }));
        page.send();
        yield* settled(() => page.menu() !== null);
        press(page.element, '[role="menuitem"]');
        yield* settled(() => page.form() !== null);
        page.name("harbor");
        page.create();
        yield* settled(() => page.sentMessages().length > 0);
        expect(page.opened).toStrictEqual([harbor.id]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "waits for the list of workspaces, and then opens the menu when it is empty, as it does not take a list that is not there for one that is empty",
    () =>
      Effect.gen(function* () {
        const page = yield* firstPage([], { unknown: true });
        page.type("Read the README");
        page.send();
        yield* settled(() => page.status() !== null);
        expect([page.form(), page.menu(), page.status()]).toStrictEqual([
          null,
          null,
          "Loading workspaces…",
        ]);
        yield* SubscriptionRef.set(page.known, true);
        yield* settled(() => page.menu() !== null);
        expect([page.form(), page.status()]).toStrictEqual([null, null]);
        expect(page.calls).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "withdraws the ask that waits for the list of workspaces when that list fails, and keeps the text",
    () =>
      Effect.gen(function* () {
        const page = yield* firstPage([], {
          unknown: true,
          listing: { _tag: "Offline", reason: "pico/server stopped" },
        });
        page.type("Read the README");
        page.send();
        yield* settled(() => page.status() !== null);
        yield* SubscriptionRef.set(page.known, true);
        yield* settled(() => page.element.querySelector('[role="alert"]') !== null);
        yield* settled(() => false);
        expect([page.status(), page.form(), page.menu(), page.calls]).toStrictEqual([
          null,
          null,
          null,
          [],
        ]);
        expect(fieldText(page.field)).toBe("Read the README");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves the ask of one session behind when the page opens another, so that the other asks for itself and sends only its own message",
    () =>
      Effect.gen(function* () {
        const page = yield* firstPage([], { unknown: true });
        yield* page.drafts.begin(s2, null);
        page.type("From the first");
        page.send();
        yield* settled(() => page.status() !== null);
        page.openSession(s2);
        yield* settled(() => page.status() === null);
        expect(page.status()).toBeNull();
        const field = messageField(page.element);
        if (field === null) return yield* Effect.die("no message field");
        typeInto(field, "From the second");
        pressEnter(field, {});
        yield* settled(() => page.status() !== null);
        expect(page.status()).toBe("Loading workspaces…");
        yield* SubscriptionRef.set(page.known, true);
        yield* settled(() => page.menu() !== null);
        press(page.element, '[role="menuitem"]');
        yield* settled(() => page.form() !== null);
        page.name("harbor");
        page.create();
        yield* settled(() => page.sentMessages().length > 0);
        yield* settled(() => false);
        expect(page.sentMessages()).toStrictEqual([{ session: s2, text: "From the second" }]);
        expect((yield* page.drafts.of(s1)).text).toBe("From the first");
      }).pipe(Effect.scoped),
  );

  it.effect("closes the form of one session when the page opens another, and sends nothing", () =>
    Effect.gen(function* () {
      const page = yield* firstPage([]);
      yield* page.drafts.begin(s2, null);
      page.type("From the first");
      page.send();
      yield* settled(() => page.menu() !== null);
      press(page.element, '[role="menuitem"]');
      yield* settled(() => page.form() !== null);
      page.openSession(s2);
      yield* settled(() => page.form() === null);
      expect(page.form()).toBeNull();
      expect(page.calls).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("neither asks for a workspace nor sends while no model is chosen", () =>
    Effect.gen(function* () {
      const page = yield* firstPage([], { model: false });
      page.type("Read the README");
      page.send();
      yield* settled(() => false);
      expect([page.form(), page.menu(), page.calls]).toStrictEqual([null, null, []]);
    }).pipe(Effect.scoped),
  );
});
