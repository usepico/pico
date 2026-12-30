// @vitest-environment happy-dom
import { beforeEach, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { StackStore } from "@usepico/ui-mobile/stack-store";
import { demo, phoneWith, settled, shop } from "../../../test/phone.ts";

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

const store = StackStore.layer("a/").pipe(Layer.provide(KeyValueStore.layerMemory));

it.effect(
  "a new session on the phone starts from the tree or the menu, is typed and sent on a page of its own, which takes no focus by itself, and an empty one goes with Back",
  () =>
    Effect.gen(function* () {
      const { press, button, header, pages, calls, kept } = yield* phone;
      const field = () => pages.querySelector("textarea");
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
      area.value = "hello";
      area.dispatchEvent(new Event("input", { bubbles: true }));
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
  "a new session on the phone with no workspace opens its page without one, and the first send asks for a workspace and goes once it is made",
  () =>
    Effect.gen(function* () {
      const { press, button, calls, kept, pages } = yield* phoneWith([]);
      yield* press("New session");
      yield* settled(() => pages.querySelector("textarea") !== null);
      expect((yield* kept).map(({ start }) => start?.workspace)).toStrictEqual([null]);
      yield* settled(() => pages.querySelector("h2")?.textContent === "What should we do?");
      expect(pages.querySelector("h2")?.textContent).toBe("What should we do?");
      const area = pages.querySelector("textarea");
      if (area === null) return yield* Effect.die("no message field");
      area.value = "Read the README";
      area.dispatchEvent(new Event("input", { bubbles: true }));
      yield* press("Select model");
      yield* settled(() => document.querySelector('[role="option"]') !== null);
      document.querySelector<HTMLElement>('[role="option"]')?.click();
      yield* settled(() => button("Send")?.hasAttribute("disabled") === false);
      yield* press("Send");
      yield* settled(() => button("Create") !== undefined);
      expect(calls).toStrictEqual([]);
      expect(area.value).toBe("Read the README");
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
