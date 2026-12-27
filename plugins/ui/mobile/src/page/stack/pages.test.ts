// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import { Drafts, type ShownTabs } from "@usepico/ui/client";
import { DraftsLive, DraftStore, Leaving } from "@usepico/ui-page/front-end";
import { deviceDbAt } from "@usepico/ui-page/testing";
import { WorkspaceId } from "@usepico/workspaces/api";
import { tempDir } from "@usepico/kernel/testing";
import * as SqlClient from "effect/sql/SqlClient";
import { SessionId } from "@usepico/transcript/api";
import { memoryDrafts } from "@usepico/ui/testing";
import { type OpenRequest, type Plugin, Plugins, shownTabs } from "@usepico/ui-page/front-end";
import { showStack } from "@usepico/ui-mobile/pages";
import { StackStore } from "@usepico/ui-mobile/stack-store";
import { todoOver } from "../../../test/plugins.ts";

const stackKey = "/home/a/server/pico/ui/stack";

const deviceStore = StackStore.layer("/home/a/server/").pipe(
  Layer.provideMerge(KeyValueStore.layerMemory),
);

const width = 400;

interface Slide {
  readonly page: Element;
  readonly from: string;
  readonly to: string;
  readonly end: () => void;
}

// The slides the pages were asked to make, each running until the test ends it.
let slides: Array<Slide> = [];
let reducedMotion = false;
// Whether the todo plugin's layer is there for a page, which mounts once this answers.
let todoHeld: Effect.Effect<boolean, never, Scope.Scope> = Effect.succeed(true);

// happy-dom lays nothing out, draws no animation and has no popover.
beforeEach(() => {
  slides = [];
  reducedMotion = false;
  todoHeld = Effect.succeed(true);
  Element.prototype.animate = function (this: Element, frames) {
    const [from, to] = (frames as Array<{ readonly transform: string }>).map((f) => f.transform);
    const animation = { onfinish: null as (() => void) | null, cancel: () => {} };
    slides.push({
      page: this,
      from: from ?? "",
      to: to ?? "",
      end: () => animation.onfinish?.(),
    });
    return animation as never;
  };
  window.matchMedia = () => ({ matches: reducedMotion }) as MediaQueryList;
  HTMLElement.prototype.showPopover = () => {};
  HTMLElement.prototype.hidePopover = () => {};
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, value: width });
});
afterEach(() => {
  Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
});

class SessionList extends Feature.Service<SessionList>()("pico/workspaces-ui/tree", {
  props: Schema.Struct({}),
}) {}

const settled = (check: () => boolean) =>
  Effect.yieldNow.pipe(Effect.repeat({ until: check, times: 1_000 }));

const list = { feature: "acme/todo/list", props: {} };
const item = (id: string) => ({ feature: "acme/todo/item", props: { id } });

// Shows the phone's stack in a fresh document until the returned close, over the device store of the
// caller's context, with the todo fixture and a plugin that lists the session list in its tabs.
const showWith = <R>(built: Effect.Effect<Context.Context<R>, never, Scope.Scope>) =>
  Effect.gen(function* () {
    const requests = yield* Queue.unbounded<OpenRequest>();
    const todo = { ...(yield* todoOver(requests)), hold: Effect.suspend(() => todoHeld) };
    const workspaces: Plugin = {
      ...todo,
      plugin: "pico/workspaces-ui",
      context: Context.empty(),
      tabs: [SessionList],
      sidebars: [],
    };
    const scope = yield* Scope.make();
    const bar = document.createElement("header");
    const pages = document.createElement("main");
    document.body.replaceChildren(bar, pages);
    const tabs = yield* shownTabs;
    const told: Array<ShownTabs> = [];
    yield* Stream.runForEach(Stream.fromPubSub(tabs), (each) =>
      Effect.sync(() => told.push(each)),
    ).pipe(Effect.forkScoped);
    const drafts = yield* built;
    yield* showStack({ bar, pages, pair: () => {} }, requests, tabs).pipe(
      Effect.provideService(Plugins, Plugins.of({ plugins: Stream.make([workspaces, todo]) })),
      Effect.provideContext(drafts as Context.Context<Drafts>),
      Scope.provide(scope),
    );
    const shown = () => [...pages.querySelectorAll<HTMLElement>(".pico-tab")];
    const inView = () => shown().filter((page) => !page.inert);
    const button = (label: string) =>
      [...document.querySelectorAll("button")].find(
        (each) => !each.hidden && (each.getAttribute("aria-label") ?? each.textContent) === label,
      );
    const title = () => bar.querySelector("h1")?.textContent;
    const endSlides = () => {
      for (const slide of slides.splice(0)) slide.end();
    };
    return {
      context: drafts,
      drafts: Context.get(drafts as Context.Context<Drafts>, Drafts),
      pages,
      shown,
      inView,
      button,
      title,
      endSlides,
      tabs,
      told,
      open: (tab: { readonly feature: string; readonly props: unknown }) =>
        Effect.gen(function* () {
          const before = title();
          const count = shown().length;
          yield* Queue.offer(requests, { ...tab, where: "tab", caller: null });
          yield* settled(() => title() !== "" && (title() !== before || shown().length !== count));
          endSlides();
        }),
      // A finger that goes through these points, 16 ms apart, and leaves the screen after the last.
      touch: (points: ReadonlyArray<readonly [x: number, y: number]>, ending = "touchend") => {
        const at = (type: string, [x, y]: readonly [number, number], n: number) => {
          const touch = { clientX: x, clientY: y } as Touch;
          const event = new TouchEvent(type, {
            cancelable: true,
            bubbles: true,
            touches: type === "touchend" ? [] : [touch],
          });
          Object.defineProperty(event, "timeStamp", { value: n * 16 });
          pages.dispatchEvent(event);
          return event.defaultPrevented;
        };
        const taken = points.map((point, n) => at(n === 0 ? "touchstart" : "touchmove", point, n));
        return {
          taken,
          places: shown().map((page) => page.style.transform),
          lift: () => at(ending, points.at(-1) ?? [0, 0], points.length),
        };
      },
      // A finger that comes down while another one is on the screen.
      secondFinger: ([x, y]: readonly [number, number]) =>
        pages.dispatchEvent(
          new TouchEvent("touchstart", {
            bubbles: true,
            touches: [{ clientX: 320, clientY: 300 } as Touch, { clientX: x, clientY: y } as Touch],
          }),
        ),
      close: Scope.close(scope, Exit.void),
    };
  });

const show = showWith(Layer.build(memoryDrafts()));

const stored = (check: (json: string) => boolean) =>
  Effect.gen(function* () {
    const store = yield* KeyValueStore.KeyValueStore;
    yield* Effect.andThen(Effect.yieldNow, store.get(stackKey)).pipe(
      Effect.repeat({ until: (json) => json !== undefined && check(json), times: 1_000 }),
    );
  });

describe("the phone's stack of pages", () => {
  it.effect(
    "shows the page of a draft that moved at its new id when the app replaced the page before the page followed, from the id the draft remembers",
    () =>
      Effect.gen(function* () {
        const [old, fresh] = ["01KDVDNA006WS0A7AS7VS1T4T1", "01KDVDNA006WS0A7AS7VS1T4T2"];
        const dir = yield* tempDir;
        const database = yield* Layer.build(Layer.orDie(deviceDbAt(`${dir}/device.db`)));
        const real = () =>
          Layer.build(
            DraftsLive.pipe(
              Layer.provideMerge(DraftStore.layer("a/")),
              Layer.provide(
                Layer.succeedContext(
                  Context.add(database, Leaving, Leaving.of({ run: () => Effect.void })),
                ),
              ),
            ),
          );
        const first = yield* showWith<Drafts | DraftStore>(real());
        yield* first.open(item(old));
        yield* stored((json) => json.includes(old));
        yield* first.drafts.begin(
          SessionId.make(old),
          WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W1"),
        );
        yield* first.drafts.update(SessionId.make(old), (draft) => ({ ...draft, text: "hello" }));
        yield* first.drafts.move(SessionId.make(old), SessionId.make(fresh));
        yield* Context.get(first.context, DraftStore).written;
        // The stack the page saved before it followed.
        const kv = yield* KeyValueStore.KeyValueStore;
        yield* kv.set(stackKey, `[{"feature":"acme/todo/item","props":{"id":"${old}"}}]`);
        yield* first.close;

        const second = yield* showWith<Drafts | DraftStore>(real());
        yield* stored((json) => json.includes(fresh) && !json.includes(old));
        expect(second.told.at(-1)?.near.map(({ props }) => props)).toStrictEqual([
          { id: fresh },
          {},
        ]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "is replaced only once a draft that moves is stored and its page follows, as the page waits for the drafts and the stack, and a start after the page went anyway repairs the page from the draft",
    () =>
      Effect.gen(function* () {
        const [old, fresh] = ["01KDVDNA006WS0A7AS7VS1T4T1", "01KDVDNA006WS0A7AS7VS1T4T2"];
        const dir = yield* tempDir;
        const database = yield* Layer.build(Layer.orDie(deviceDbAt(`${dir}/device.db`)));
        const sql = Context.get(database, SqlClient.SqlClient);
        const real = Layer.build(
          DraftsLive.pipe(
            Layer.provideMerge(DraftStore.layer("a/")),
            Layer.provide(
              Layer.succeedContext(
                Context.add(database, Leaving, Leaving.of({ run: () => Effect.void })),
              ),
            ),
          ),
        );
        const phone = yield* showWith<Drafts | DraftStore>(real);
        const draftStore = Context.get(phone.context, DraftStore);
        const stack = yield* StackStore;
        const kv = yield* KeyValueStore.KeyValueStore;
        yield* phone.open(item(old));
        yield* stored((json) => json.includes(old));
        yield* phone.drafts.begin(
          SessionId.make(old),
          WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W1"),
        );
        yield* phone.drafts.update(SessionId.make(old), (draft) => ({ ...draft, text: "hello" }));
        yield* draftStore.written;

        const busy = yield* Deferred.make<void>();
        yield* sql.withTransaction(Deferred.await(busy)).pipe(Effect.forkScoped);
        yield* Effect.yieldNow;
        yield* Effect.forkChild(phone.drafts.move(SessionId.make(old), SessionId.make(fresh)));
        yield* settled(() => false);
        const kept = yield* Effect.forkChild(Effect.andThen(draftStore.written, stack.written));
        yield* settled(() => false);
        expect(kept.pollUnsafe()).toBeUndefined();
        yield* Deferred.succeed(busy, undefined);
        yield* Fiber.join(kept);
        const json = yield* kv.get(stackKey);
        expect([json?.includes(fresh), json?.includes(old)]).toStrictEqual([true, false]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "shows a page of a draft that moved to another id at its new id, in its place, and saves the stack so",
    () =>
      Effect.gen(function* () {
        const phone = yield* show;
        const [old, fresh] = ["01KDVDNA006WS0A7AS7VS1T4T1", "01KDVDNA006WS0A7AS7VS1T4T2"];
        yield* phone.open(item("other"));
        yield* phone.open(item(old));
        yield* stored((json) => json.includes(old));
        yield* phone.drafts.update(SessionId.make(old), (draft) => ({ ...draft, text: "hello" }));
        yield* phone.drafts.move(SessionId.make(old), SessionId.make(fresh));
        yield* stored((json) => json.includes(fresh) && !json.includes(old));
        expect(phone.told.at(-1)?.near.map(({ props }) => props)).toStrictEqual([
          { id: fresh },
          { id: "other" },
          {},
        ]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "starts on the session list with the menu, pushes the page a plugin offers there, and goes back to the list, which kept its element",
    () =>
      Effect.gen(function* () {
        const phone = yield* show;
        expect([phone.title(), phone.button("Back")]).toStrictEqual(["Sessions", undefined]);
        const [home] = phone.shown();
        phone.button("Open a page")?.click();
        yield* settled(() => phone.button("acme/todo/list") !== undefined);
        phone.button("acme/todo/list")?.click();
        phone.endSlides();
        yield* settled(() => phone.pages.querySelector("input") !== null);
        expect([phone.title(), phone.button("Open a page"), phone.button("Pair")]).toStrictEqual([
          "list",
          undefined,
          undefined,
        ]);
        expect(phone.inView()).toStrictEqual([phone.shown()[1]]);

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
      for (const damaged of ["{", '{"feature":"acme/todo/list"}', '[{"props":{}}]', ""]) {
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
      todoHeld = Deferred.await(ready);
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
        todoHeld = Effect.never;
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
        todoHeld = Effect.never;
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
      todoHeld = Effect.acquireRelease(Effect.succeed(true), () =>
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
        expect(phone.told.at(-1)).toStrictEqual({ near: [item("1"), list, home], others: [] });
        for (let back = 0; back < 2; back += 1) {
          phone.button("Back")?.click();
          phone.endSlides();
        }
        yield* settled(() => false);
        expect(phone.told.at(-1)).toStrictEqual({ near: [home], others: [] });
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("moves no page when the phone asks for reduced motion", () =>
    Effect.gen(function* () {
      reducedMotion = true;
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
});
