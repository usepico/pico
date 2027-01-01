// @vitest-environment happy-dom
import { beforeEach, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { fieldText, typeInto } from "@usepico/composer-ui/testing";
import { demo, phoneWith, settled, shop } from "../../../test/phone.ts";
import { freshStack, savedStack } from "../../../test/stack.ts";

// Ends each slide a page was asked to make, once the test lets pages slide.
let slides: Array<() => void> = [];

beforeEach(() => {
  HTMLElement.prototype.showPopover = () => {};
  HTMLElement.prototype.hidePopover = () => {};
  window.matchMedia = () => ({ matches: true }) as never;
  slides = [];
  Element.prototype.animate = () => {
    const animation = { onfinish: null as (() => void) | null, cancel: () => {} };
    slides.push(() => animation.onfinish?.());
    return animation as never;
  };
});

const phone = phoneWith([demo]);

const store = savedStack();

it.effect(
  "a new session on the phone starts from the tree or the menu, is typed and sent on a page of its own, which takes no focus by itself, and an empty one goes with Back",
  () =>
    Effect.gen(function* () {
      const { press, button, header, pages, calls, kept } = yield* phone;
      const field = () => pages.querySelector("[data-message-field]");
      yield* press("New session");
      yield* settled(() => field() !== null);
      expect(pages.querySelector("h2:last-of-type")).not.toBeNull();
      expect(document.activeElement).not.toBe(field());
      expect(yield* kept).toHaveLength(1);
      yield* settled(() => header() === "New session");
      expect(header()).toBe("New session");
      yield* press("Back");
      yield* settled(() => field() === null);
      yield* settled(() => false);
      expect(yield* kept).toStrictEqual([]);

      yield* press("Open a page");
      const entry = () => document.querySelector<HTMLElement>('[role="menuitem"]');
      yield* settled(() => entry()?.textContent === "New session");
      expect(entry()?.textContent).toBe("New session");
      entry()?.click();
      yield* settled(() => field() !== null);
      const area = field();
      if (area === null) return yield* Effect.die("no message field");
      typeInto(area, "hello");
      yield* settled(() => header() === "hello");
      expect(header()).toBe("hello");
      yield* press("Select model");
      yield* settled(() => document.querySelector('[role="option"]') !== null);
      document.querySelector<HTMLElement>('[role="option"]')?.click();
      yield* settled(() => button("Send")?.hasAttribute("disabled") === false);
      yield* press("Send");
      yield* settled(() => calls.length === 3);
      const session = calls[0]?.input["session"];
      const model = { provider: "acme", model: "d-1" };
      expect(calls).toMatchObject([
        { name: "pico/workspaces/open", input: { workspace: demo.id, session } },
        { name: "pico/loop/create", input: { id: session, cwd: "/tmp/demo", model } },
        { name: "pico/loop/send", input: { session, text: "hello" } },
      ]);
      yield* settled(
        () => pages.querySelector(`[aria-label="Session ${String(session)}"]`) !== null,
      );
      expect(field()).toBe(area);
      expect(header()).toBe("hello");
      yield* press("Back");
      yield* settled(() => button("hello") !== undefined);
      expect([header(), button("hello") !== undefined]).toStrictEqual(["Sessions", true]);
    }).pipe(Effect.provide(store), Effect.scoped),
);

it.effect(
  "New pressed while an empty new session still slides away starts another one, which stays, and the one that slides keeps its page until it is gone",
  () =>
    Effect.gen(function* () {
      const { press, pages, kept } = yield* phone;
      window.matchMedia = () => ({ matches: false }) as never;
      const sections = () => pages.querySelectorAll('section[aria-label="New session"]').length;
      const endSlides = Effect.sync(() => {
        for (const end of slides.splice(0)) end();
      });
      yield* press("New session");
      yield* settled(() => sections() === 1 && slides.length > 0);
      yield* endSlides;
      const [first] = yield* kept;
      yield* press("Back");
      yield* settled(() => false);
      expect([sections(), yield* kept]).toStrictEqual([1, [first]]);
      yield* press("New session");
      yield* settled(() => sections() === 1 && slides.length > 2);
      yield* endSlides;
      yield* settled(() => false);
      const left = yield* kept;
      expect(left).toHaveLength(1);
      expect(left[0]?.session).not.toBe(first?.session);
      expect(sections()).toBe(1);
    }).pipe(Effect.provide(store), Effect.scoped),
);

it.effect(
  "a new workspace on the phone is made of a typed path, as there is no folder dialog, and gets the draft",
  () =>
    Effect.gen(function* () {
      const { press, button, calls, kept } = yield* phone;
      yield* press("New session");
      yield* press("Workspace: demo");
      const entry = () =>
        [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
          ({ textContent }) => textContent === "New workspace…",
        );
      yield* settled(() => entry()?.closest("[data-open]") != null);
      entry()?.click();
      yield* settled(() => button("Create") !== undefined);
      expect(button("Choose folder…")).toBeUndefined();
      const label = [...document.querySelectorAll("label")].find(
        ({ textContent }) => textContent === "Folder (optional)",
      );
      const folder = document.querySelector<HTMLInputElement>(`[id="${label?.htmlFor}"]`);
      if (folder === null) return yield* Effect.die("no field for the folder");
      folder.value = "/Users/sam/shop";
      folder.dispatchEvent(new Event("input", { bubbles: true }));
      yield* press("Create");
      yield* settled(() => button("Create") === undefined);
      expect(calls).toStrictEqual([
        { name: "pico/workspaces/create", input: { name: "shop", projects: ["/Users/sam/shop"] } },
      ]);
      expect((yield* kept).map(({ start }) => start?.workspace)).toStrictEqual([shop.id]);
    }).pipe(Effect.provide(store), Effect.scoped),
);

it.effect(
  "a new session on the phone with no workspace opens its page without one, and the first send opens a menu of No workspace and New workspace…, whose New workspace… asks for a folder and goes once it is made",
  () =>
    Effect.gen(function* () {
      const { press, button, calls, kept, pages } = yield* phoneWith([]);
      yield* press("New session");
      yield* settled(() => pages.querySelector("[data-message-field]") !== null);
      expect((yield* kept).map(({ start }) => start?.workspace)).toStrictEqual([null]);
      yield* settled(() => pages.querySelector("h2")?.textContent === "What should we do?");
      expect(pages.querySelector("h2")?.textContent).toBe("What should we do?");
      const area = pages.querySelector("[data-message-field]");
      if (area === null) return yield* Effect.die("no message field");
      typeInto(area, "Read the README");
      yield* press("Select model");
      yield* settled(() => document.querySelector('[role="option"]') !== null);
      document.querySelector<HTMLElement>('[role="option"]')?.click();
      yield* settled(() => button("Send")?.hasAttribute("disabled") === false);
      yield* press("Send");
      const entries = () =>
        [...document.querySelectorAll<HTMLElement>('[data-open] [role^="menuitem"]')].map(
          ({ textContent }) => textContent,
        );
      yield* settled(() => entries().length > 0);
      expect(entries()).toStrictEqual(["No workspace", "New workspace…"]);
      expect(calls).toStrictEqual([]);
      expect(fieldText(area)).toBe("Read the README");
      document.querySelector<HTMLElement>('[data-open] [role="menuitem"]')?.click();
      yield* settled(() => button("Create") !== undefined);
      const label = [...document.querySelectorAll("label")].find(
        ({ textContent }) => textContent === "Folder (optional)",
      );
      const folder = document.querySelector<HTMLInputElement>(`[id="${label?.htmlFor}"]`);
      if (folder === null) return yield* Effect.die("no field for the folder");
      folder.value = "/Users/sam/shop";
      folder.dispatchEvent(new Event("input", { bubbles: true }));
      yield* press("Create");
      yield* settled(() => calls.length === 4);
      expect(calls.map(({ name }) => name)).toStrictEqual([
        "pico/workspaces/create",
        "pico/workspaces/open",
        "pico/loop/create",
        "pico/loop/send",
      ]);
      expect(calls[3]?.input).toMatchObject({ text: "Read the README" });
    }).pipe(Effect.provide(store), Effect.scoped),
);

it.effect(
  "a new session on the phone chooses No workspace from the menu of the chip, and keeps it in its draft",
  () =>
    Effect.gen(function* () {
      const chosen = yield* phone;
      yield* chosen.press("New session");
      yield* chosen.press("Workspace: demo");
      const radios = () => [
        ...document.querySelectorAll<HTMLElement>('[data-open] [role="menuitemradio"]'),
      ];
      yield* settled(() => radios().length === 2);
      expect(radios().map(({ textContent }) => textContent)).toStrictEqual([
        "demo",
        "No workspace",
      ]);
      radios()[1]?.click();
      yield* chosen.press("Workspace: No workspace");
      yield* settled(() => radios().length === 2);
      expect(radios().map((each) => each.getAttribute("aria-checked"))).toStrictEqual([
        "false",
        "true",
      ]);
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(chosen.pages.querySelector('section[aria-label="New session"] h2')?.textContent).toBe(
        "What should we do?",
      );
      expect((yield* chosen.kept).map(({ start }) => start?.workspace)).toStrictEqual(["none"]);
    }).pipe(Effect.provide(store), Effect.scoped),
);

it.effect(
  "the first send of a new session on the phone in a home with no workspace goes to no workspace when No workspace is picked",
  () =>
    Effect.gen(function* () {
      const empty = yield* phoneWith([]);
      yield* empty.press("New session");
      yield* settled(() => empty.pages.querySelector("[data-message-field]") !== null);
      const area = empty.pages.querySelector("[data-message-field]");
      if (area === null) return yield* Effect.die("no message field");
      typeInto(area, "Read the README");
      yield* empty.press("Select model");
      yield* settled(() => document.querySelector('[role="option"]') !== null);
      document.querySelector<HTMLElement>('[role="option"]')?.click();
      yield* settled(() => empty.button("Send")?.hasAttribute("disabled") === false);
      yield* empty.press("Send");
      yield* settled(() => document.querySelector('[data-open] [role="menuitemradio"]') !== null);
      document.querySelector<HTMLElement>('[data-open] [role="menuitemradio"]')?.click();
      yield* settled(() => empty.calls.length === 3);
      expect(empty.calls.map(({ name }) => name)).toStrictEqual([
        "pico/workspaces/open",
        "pico/loop/create",
        "pico/loop/send",
      ]);
      expect(empty.calls[0]?.input).toMatchObject({ workspace: null });
    }).pipe(Effect.provide(store), Effect.scoped),
);

it.effect(
  "opens on a new session when the host's stack was never saved, which is a host that was just paired, and on its list when it was",
  () =>
    Effect.gen(function* () {
      const { pages, header, button, kept } = yield* phone;
      yield* settled(() => pages.querySelector("[data-message-field]") !== null);
      yield* settled(() => header() === "New session");
      expect(header()).toBe("New session");
      expect(button("Hosts")).toBeDefined();
      expect(yield* kept).toHaveLength(1);
    }).pipe(Effect.provide(freshStack()), Effect.scoped),
);

it.effect("opens on the session list when the host saved a stack before, also an empty one", () =>
  Effect.gen(function* () {
    const { pages, header, button } = yield* phone;
    yield* settled(() => button("New session") !== undefined);
    yield* settled(() => false);
    expect([
      header(),
      pages.querySelector("[data-message-field]"),
      button("Hosts") !== undefined,
    ]).toStrictEqual(["Sessions", null, true]);
  }).pipe(Effect.provide(store), Effect.scoped),
);

it.effect(
  "gives the message field the focus when a control that hands the focus over is pressed and goes, as a card's close button does, though a tap focuses no button",
  () =>
    Effect.gen(function* () {
      const { press, pages } = yield* phone;
      const field = () => pages.querySelector<HTMLElement>("[data-message-field]");
      yield* press("New session");
      yield* settled(() => field() !== null);
      const page = field()?.closest<HTMLElement>(".pico-tab");
      if (page === null || page === undefined) return yield* Effect.die("no page");
      const close = document.createElement("button");
      close.setAttribute("data-focus-handover", "");
      page.append(close);
      close.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      close.remove();
      yield* settled(() => document.activeElement === field());
      expect(document.activeElement).toBe(field());
    }).pipe(Effect.provide(store), Effect.scoped),
);
