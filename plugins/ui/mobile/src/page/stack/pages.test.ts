// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { styles } from "@usepico/ui-mobile/shell";
import { SessionId } from "@usepico/transcript/api";
import {
  deviceStore,
  item,
  list,
  registerStackHooks,
  settled,
  show,
  slides,
  state,
  stackKey,
  stored,
} from "../../../test/stack.ts";

registerStackHooks();

describe("the phone's stack of pages", () => {
  it.effect("never draws the back button on the list, also before the stack has loaded", () =>
    Effect.gen(function* () {
      // The bar is in the document from the moment its buttons are added, and the stack takes a moment to load.
      const drawn: Array<string> = [];
      const prepend: typeof Element.prototype.prepend = Reflect.get(Element.prototype, "prepend");
      Element.prototype.prepend = function (this: Element, ...nodes: Array<Node | string>) {
        for (const node of nodes)
          if (node instanceof HTMLElement && !node.hidden && node.tagName === "BUTTON")
            drawn.push(node.getAttribute("aria-label") ?? "");
        return prepend.apply(this, nodes);
      };
      const phone = yield* show.pipe(
        Effect.ensuring(
          Effect.sync(() => {
            Element.prototype.prepend = prepend;
          }),
        ),
      );
      yield* settled(() => phone.title() === "Sessions");
      expect(drawn).toStrictEqual(["Open a page"]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("listens for the sessions that the app opens before it says where the page is", () =>
    Effect.gen(function* () {
      const phone = yield* show;
      yield* settled(() => phone.said.includes("atRoot"));
      expect(phone.said.slice(0, 2)).toStrictEqual(["listens", "atRoot"]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  const session = "01KDVDNA006WS0A7AS7VS1T4T1";

  it.effect("opens a session at once, and goes back when pico then says it does not have it", () =>
    Effect.gen(function* () {
      const answer = yield* Deferred.make<boolean>();
      state.hasSession = () => Deferred.await(answer);
      const phone = yield* show;
      yield* phone.openSession(session);
      yield* settled(() => phone.shown().length === 2);
      phone.endSlides();
      expect(phone.shown().length).toBe(2);
      yield* Deferred.succeed(answer, false);
      yield* settled(() => {
        phone.endSlides();
        return phone.shown().length === 1;
      });
      expect(phone.shown().length).toBe(1);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("keeps a session that pico has", () =>
    Effect.gen(function* () {
      state.hasSession = () => Effect.succeed(true);
      const phone = yield* show;
      yield* phone.openSession(session);
      yield* settled(() => phone.shown().length === 2);
      phone.endSlides();
      yield* Effect.yieldNow.pipe(Effect.repeat({ times: 20 }));
      expect(phone.shown().length).toBe(2);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("does not go back for a missing session when another page is on top by then", () =>
    Effect.gen(function* () {
      const answer = yield* Deferred.make<boolean>();
      state.hasSession = () => Deferred.await(answer);
      const phone = yield* show;
      yield* phone.openSession(session);
      yield* settled(() => phone.shown().length === 2);
      phone.endSlides();
      yield* phone.open(list);
      expect(phone.shown().length).toBe(3);
      yield* Deferred.succeed(answer, false);
      yield* Effect.yieldNow.pipe(Effect.repeat({ times: 20 }));
      phone.endSlides();
      expect(phone.shown().length).toBe(3);
      expect(phone.title()).toBe("list");
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "starts on the session list with the menu, pushes the page a plugin offers there, and goes back to the list, which kept its element",
    () =>
      Effect.gen(function* () {
        const phone = yield* show;
        expect([phone.title(), phone.button("Back")]).toStrictEqual(["Sessions", undefined]);
        expect(
          phone
            .button("Open a page")
            ?.querySelector("svg[aria-hidden=true] > use")
            ?.getAttribute("href"),
        ).toBe("#pico-icon-menu");
        const [home] = phone.shown();
        phone.button("Open a page")?.click();
        yield* settled(() => phone.button("acme/todo/list") !== undefined);
        phone.button("acme/todo/list")?.click();
        phone.endSlides();
        yield* settled(() => phone.pages.querySelector("input") !== null);
        expect([
          phone.title(),
          phone.button("Open a page"),
          phone.button("Hosts") !== undefined,
        ]).toStrictEqual(["list", undefined, true]);
        expect(phone.inView()).toStrictEqual([phone.shown()[1]]);
        expect(
          phone.button("Back")?.querySelector("svg[aria-hidden=true] > use")?.getAttribute("href"),
        ).toBe("#pico-icon-chevron-left");

        phone.button("Back")?.click();
        phone.endSlides();
        yield* settled(() => phone.shown().length === 1);
        expect(phone.title()).toBe("Sessions");
        expect(phone.shown()).toStrictEqual([home]);
        expect(phone.inView()).toStrictEqual([home]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "shows each page of drafts that moved one after the other, also through two moves of one",
    () =>
      Effect.gen(function* () {
        const phone = yield* show;
        const id = (n: number) => SessionId.make(`01KDVDNA006WS0A7AS7VS1T4T${n}`);
        for (const n of [1, 2, 3]) yield* phone.open(item(id(n)));
        for (const n of [1, 2, 3]) {
          yield* phone.drafts.update(id(n), (draft) => ({ ...draft, text: "hello" }));
          yield* phone.drafts.move(id(n), id(n + 3));
        }
        yield* phone.drafts.move(id(4), id(7));
        yield* stored((json) => [7, 5, 6].every((n) => json.includes(id(n))));
        expect(phone.told.at(-1)?.near.map(({ props }) => props)).toStrictEqual([
          { id: id(6) },
          { id: id(5) },
          { id: id(7) },
          {},
        ]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "gives the place a request names to the page it opens, to the one already in view and to one that was under another page, and none to a request without a place",
    () =>
      Effect.gen(function* () {
        const phone = yield* show;
        const place = (seq: number) => ({ session: "01KDVDNA006WS0A7AS7VS1T4T1", seq });
        const given = (seq: number) => [JSON.stringify(place(seq))];

        yield* phone.openAt(item("1"), place(3));
        expect(phone.received()).toStrictEqual(given(3));

        yield* phone.openAt(item("1"), place(4));
        expect(phone.shown().length).toBe(2);
        expect(phone.received()).toStrictEqual(given(4));

        yield* phone.open(item("2"));
        yield* phone.open(item("3"));
        yield* phone.openAt(item("2"), place(5));
        expect(phone.inView()).toStrictEqual([phone.shown()[2]]);
        expect(phone.received()).toStrictEqual(given(5));

        yield* phone.open(item("4"));
        expect(phone.received()).toStrictEqual([null]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "offers in the menu what the plugins list, without the session list it opens from",
    () =>
      Effect.gen(function* () {
        const phone = yield* show;
        phone.button("Open a page")?.click();
        yield* settled(() => phone.button("acme/todo/list") !== undefined);
        const items = [...document.querySelectorAll("[role=menuitem]")];
        expect(items.map((item) => item.textContent)).toStrictEqual(["acme/todo/list"]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "puts a page a component opens on top of its own, and one it opens with replace in its own place, so back leaves out the replaced one",
    () =>
      Effect.gen(function* () {
        const phone = yield* show;
        yield* phone.open(list);
        const press = (label: string) =>
          Effect.gen(function* () {
            yield* settled(() => phone.button(label) !== undefined);
            const before = phone.title();
            phone.button(label)?.click();
            yield* settled(() => phone.title() !== before);
            phone.endSlides();
          });
        yield* press("buy milk");
        expect(phone.title()).toBe("item");
        yield* press("Edit here");
        expect(phone.title()).toBe("edit");
        yield* settled(() => phone.shown().length === 3);
        yield* press("Back");
        expect(phone.title()).toBe("list");
        yield* press("Back");
        expect(phone.title()).toBe("Sessions");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "shows the same stack when it starts again, the top page in view, with why a page whose plugin is gone shows nothing",
    () =>
      Effect.gen(function* () {
        const first = yield* show;
        yield* first.open(list);
        yield* first.open({ feature: "acme/gone/page", props: { id: "1" } });
        yield* stored((json) => json.includes("acme/gone/page"));
        yield* first.close;

        const second = yield* show;
        yield* settled(() => second.inView()[0]?.textContent !== "");
        expect(second.shown().length).toBe(3);
        expect(second.title()).toBe("page");
        expect(second.inView().map((page) => page.textContent)).toStrictEqual([
          "no plugin provides acme/gone/page",
        ]);
        second.button("Back")?.click();
        second.endSlides();
        expect(second.title()).toBe("list");
        yield* second.open(item("2"));
        yield* settled(() => second.shown().length === 3);
        expect(new Set(second.shown().map((page) => page.dataset["tab"])).size).toBe(3);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("starts on the session list when the stored stack cannot be read", () =>
    Effect.gen(function* () {
      const store = yield* KeyValueStore.KeyValueStore;
      const page = (id: string) => `{"id":"${id}","tab":{"feature":"acme/todo/list","props":{}}}`;
      for (const damaged of [
        "{",
        '{"feature":"acme/todo/list"}',
        '[{"props":{}}]',
        "",
        // The stack before its pages had ids.
        '[{"feature":"acme/todo/list","props":{}}]',
        `[${page("page-1")},${page("page-1")}]`,
        `[${page("home")}]`,
        `[${page("other")}]`,
        // A number that a counter cannot go past.
        `[${page("page-9007199254740992")}]`,
      ]) {
        yield* store.set(stackKey, damaged);
        const phone = yield* show;
        expect([phone.title(), phone.shown().length]).toStrictEqual(["Sessions", 1]);
        yield* phone.close;
      }
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "slides a new page in from the right and a closed one out to the right, and keeps the closed one until it is off the screen",
    () =>
      Effect.gen(function* () {
        const phone = yield* show;
        phone.button("Open a page")?.click();
        yield* settled(() => phone.button("acme/todo/list") !== undefined);
        phone.button("acme/todo/list")?.click();
        const [home, page] = phone.shown();
        expect(slides.map(({ page, from, to }) => ({ page, from, to }))).toStrictEqual([
          { page, from: "translateX(100%)", to: "translateX(0%)" },
          { page: home, from: "translateX(0%)", to: "translateX(-30%)" },
        ]);
        phone.endSlides();
        phone.button("Back")?.click();
        expect(slides.map(({ page, from, to }) => ({ page, from, to }))).toStrictEqual([
          { page, from: "translateX(0%)", to: "translateX(100%)" },
          { page: home, from: "translateX(-30%)", to: "translateX(0%)" },
        ]);
        yield* Effect.yieldNow.pipe(Effect.repeat({ times: 100 }));
        expect(phone.shown()).toStrictEqual([home, page]);
        phone.endSlides();
        yield* settled(() => phone.shown().length === 1);
        expect(phone.shown()).toStrictEqual([home]);
        expect(phone.shown()[0]?.style.transform).toBe("");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "gives touches to the page that comes into view alone, from the start of its slide",
    () =>
      Effect.gen(function* () {
        const phone = yield* show;
        phone.button("Open a page")?.click();
        yield* settled(() => phone.button("acme/todo/list") !== undefined);
        phone.button("acme/todo/list")?.click();
        const [home, page] = phone.shown();
        expect(phone.inView()).toStrictEqual([page]);
        phone.endSlides();
        phone.button("Back")?.click();
        expect(phone.inView()).toStrictEqual([home]);
        phone.endSlides();
        expect(phone.inView()).toStrictEqual([home]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("ends a slide that still runs when another page opens or closes", () =>
    Effect.gen(function* () {
      const phone = yield* show;
      yield* phone.open(list);
      phone.button("Back")?.click();
      phone.button("Open a page")?.click();
      yield* settled(() => phone.button("acme/todo/list") !== undefined);
      phone.button("acme/todo/list")?.click();
      yield* settled(() => phone.shown().length === 2);
      const [home, page] = phone.shown();
      expect(slides.slice(2).map((slide) => slide.page)).toStrictEqual([page, home]);
      expect(phone.shown().map(({ style }) => style.transform)).toStrictEqual([
        "translateX(0%)",
        "translateX(100%)",
      ]);
      for (const slide of slides.splice(2)) slide.end();
      expect(phone.shown().map(({ style }) => style.transform)).toStrictEqual(["", ""]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("keeps a page that closes before its plugin is ready until it is off the screen", () =>
    Effect.gen(function* () {
      const ready = yield* Deferred.make<boolean>();
      state.todoHeld = Deferred.await(ready);
      const phone = yield* show;
      phone.button("Open a page")?.click();
      yield* settled(() => phone.button("acme/todo/list") !== undefined);
      phone.button("acme/todo/list")?.click();
      const [home, page] = phone.shown();
      phone.button("Back")?.click();
      yield* Deferred.succeed(ready, true);
      yield* settled(() => page?.querySelector("input") !== null);
      yield* Effect.yieldNow.pipe(Effect.repeat({ times: 100 }));
      expect(phone.shown()).toStrictEqual([home, page]);
      for (const slide of slides.splice(2)) slide.end();
      yield* settled(() => phone.shown().length === 1);
      expect(phone.shown()).toStrictEqual([home]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "takes a closed page away as its slide ends, though a plugin that is not ready holds up its cleanup",
    () =>
      Effect.gen(function* () {
        state.todoHeld = Effect.never;
        const phone = yield* show;
        phone.button("Open a page")?.click();
        yield* settled(() => phone.button("acme/todo/list") !== undefined);
        phone.button("acme/todo/list")?.click();
        const [home] = phone.shown();
        phone.endSlides();
        phone.button("Back")?.click();
        phone.endSlides();
        expect(phone.shown()).toStrictEqual([home]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "goes back to the list from a page that took another's place, though a plugin that is not ready holds up the cleanup of both",
    () =>
      Effect.gen(function* () {
        const phone = yield* show;
        const [home] = phone.shown();
        yield* phone.open(item("1"));
        yield* settled(() => phone.button("Edit here") !== undefined);
        state.todoHeld = Effect.never;
        phone.button("Edit here")?.click();
        yield* settled(() => phone.title() === "edit");
        phone.button("Back")?.click();
        phone.endSlides();
        expect(phone.title()).toBe("Sessions");
        expect(phone.shown()).toStrictEqual([home]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("lets go of the plugin a page used once the page is closed", () =>
    Effect.gen(function* () {
      const released = yield* Deferred.make<void>();
      state.todoHeld = Effect.acquireRelease(Effect.succeed(true), () =>
        Deferred.succeed(released, undefined),
      );
      const phone = yield* show;
      yield* phone.open(list);
      yield* settled(() => phone.pages.querySelector("input") !== null);
      expect(yield* Deferred.isDone(released)).toBe(false);
      phone.button("Back")?.click();
      phone.endSlides();
      yield* settled(() => Deferred.isDoneUnsafe(released));
      expect(yield* Deferred.isDone(released)).toBe(true);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "presses the button a finger went down on, though the keyboard moved it away before the finger left",
    () =>
      Effect.gen(function* () {
        const phone = yield* show;
        yield* phone.open(list);
        yield* settled(() => phone.button("buy milk") !== undefined);
        const button = phone.button("buy milk");
        const touch = { clientX: 345, clientY: 497 } as Touch;
        const setHeight = (value: number) =>
          Object.defineProperty(window, "innerHeight", { configurable: true, value });
        setHeight(538);
        button?.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, touches: [touch] }));
        setHeight(874);
        button?.dispatchEvent(new TouchEvent("touchend", { bubbles: true, cancelable: true }));
        yield* settled(() => phone.title() === "item");
        expect(phone.title()).toBe("item");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "tells the plugins of the pages as they are now, also when the user goes back while one is busy with an earlier value",
    () =>
      Effect.gen(function* () {
        const phone = yield* show;
        yield* phone.open(list);
        yield* phone.open(item("1"));
        yield* Stream.runForEach(Stream.fromPubSub(phone.tabs), () => Effect.never).pipe(
          Effect.forkScoped,
        );
        const home = { feature: "pico/workspaces-ui/tree", props: {} };
        yield* settled(() => phone.told.at(-1)?.near.length === 3);
        expect(phone.told.at(-1)).toStrictEqual({
          near: [item("1"), list, home],
          others: [],
          panel: [item("1"), list, home],
          sidebar: null,
        });
        for (let back = 0; back < 2; back += 1) {
          phone.button("Back")?.click();
          phone.endSlides();
        }
        yield* settled(() => false);
        expect(phone.told.at(-1)).toStrictEqual({
          near: [home],
          others: [],
          panel: [home],
          sidebar: null,
        });
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("moves no page when the phone asks for reduced motion", () =>
    Effect.gen(function* () {
      state.reducedMotion = true;
      const phone = yield* show;
      phone.button("Open a page")?.click();
      yield* settled(() => phone.button("acme/todo/list") !== undefined);
      phone.button("acme/todo/list")?.click();
      expect(slides).toStrictEqual([]);
      expect(phone.inView()).toStrictEqual([phone.shown()[1]]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

describe("a swipe from the left edge", () => {
  it.effect(
    "takes the page with the finger over the one below, and goes back from where the finger left it",
    () =>
      Effect.gen(function* () {
        const phone = yield* show;
        yield* phone.open(list);
        const swipe = phone.touch([
          [10, 300],
          [30, 302],
          [150, 310],
          [320, 310],
        ]);
        expect(swipe.taken).toStrictEqual([false, true, true, true]);
        expect(swipe.places).toStrictEqual(["translateX(-7.5%)", "translateX(75%)"]);
        expect(phone.title()).toBe("list");
        swipe.lift();
        expect(phone.title()).toBe("Sessions");
        expect(slides.map(({ from, to }) => [from, to])).toStrictEqual([
          ["translateX(75%)", "translateX(100%)"],
          ["translateX(-7.5%)", "translateX(0%)"],
        ]);
        phone.endSlides();
        yield* settled(() => phone.shown().length === 1);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "puts the page back when it ends early or iOS takes the touch away, and leaves a scroll and the session list alone",
    () =>
      Effect.gen(function* () {
        const phone = yield* show;
        const right = [
          [10, 300],
          [30, 300],
          [330, 300],
        ] as const;
        expect(phone.touch(right).taken).toStrictEqual([false, false, false]);
        yield* phone.open(list);
        const back = [
          ["translateX(7.5%)", "translateX(0%)"],
          ["translateX(-27.75%)", "translateX(-30%)"],
        ];
        phone
          .touch([
            [10, 300],
            [30, 300],
            [60, 300],
            [50, 300],
            [50, 300],
            [50, 300],
            [50, 300],
          ])
          .lift();
        expect(slides.map(({ from, to }) => [from, to])).toStrictEqual(back);
        phone.endSlides();
        phone.touch(right, "touchcancel").lift();
        expect(slides.map(({ to }) => to)).toStrictEqual(["translateX(0%)", "translateX(-30%)"]);
        phone.endSlides();
        const scroll = phone.touch([
          [10, 300],
          [14, 330],
          [330, 340],
        ]);
        scroll.lift();
        expect([scroll.taken, slides]).toStrictEqual([[false, false, false], []]);
        expect(phone.title()).toBe("list");
        expect(phone.inView()).toStrictEqual([phone.shown()[1]]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "puts the page back when a second finger comes down, and stays when that one lifts",
    () =>
      Effect.gen(function* () {
        const phone = yield* show;
        yield* phone.open(list);
        const swipe = phone.touch([
          [10, 300],
          [30, 300],
          [320, 300],
        ]);
        phone.secondFinger([200, 500]);
        expect(slides.map(({ from, to }) => [from, to])).toStrictEqual([
          ["translateX(75%)", "translateX(0%)"],
          ["translateX(-7.5%)", "translateX(-30%)"],
        ]);
        phone.endSlides();
        swipe.lift();
        expect(phone.title()).toBe("list");
        expect(slides).toStrictEqual([]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("ends where the page is when another page opens under the finger", () =>
    Effect.gen(function* () {
      const phone = yield* show;
      yield* phone.open(list);
      const swipe = phone.touch([
        [10, 300],
        [30, 300],
        [330, 300],
      ]);
      yield* phone.open(item("1"));
      swipe.lift();
      expect(phone.title()).toBe("item");
      expect(phone.shown().map((page) => page.style.transform)).toStrictEqual(["", "", ""]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "shows a dot after the title of a page its plugin marks, none on the list or on another page, and the mark of the page below after back",
    () =>
      Effect.gen(function* () {
        const unsaved = yield* SubscriptionRef.make(true);
        state.todoMarks = [
          {
            key: "feature/acme/todo/list",
            of: () => Stream.map(SubscriptionRef.changes(unsaved), (on) => (on ? "unsaved" : null)),
          },
        ];
        document.head.innerHTML = `<style>${styles}</style>`;
        const phone = yield* show;
        expect(phone.dot()).toBeUndefined();
        expect(phone.dotDisplay()).toBe("none");
        yield* phone.open(list);
        yield* settled(() => phone.dot() !== undefined);
        expect([phone.title(), phone.dot()]).toStrictEqual(["list", "Unsaved changes"]);
        expect(phone.dotDisplay()).toBe("block");
        expect(phone.dotBorder()).toBe("4px");
        yield* phone.open(item("1"));
        expect([phone.title(), phone.dot()]).toStrictEqual(["item", undefined]);
        phone.button("Back")?.click();
        yield* settled(() => phone.title() === "list");
        expect(phone.dot()).toBe("Unsaved changes");
        yield* SubscriptionRef.set(unsaved, false);
        yield* settled(() => phone.dot() === undefined);
        expect(phone.dotDisplay()).toBe("none");
        phone.button("Back")?.click();
        yield* settled(() => phone.title() === "Sessions");
        expect(phone.dot()).toBeUndefined();
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});
