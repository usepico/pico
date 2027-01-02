import { afterEach, beforeEach } from "@effect/vitest";
import * as Context from "effect/Context";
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
import { memoryDrafts } from "@usepico/ui/testing";
import {
  Leaving,
  type OpenRequest,
  PlaceStore,
  PlacesLive,
  type Plugin,
  Plugins,
  shownTabs,
} from "@usepico/ui-page/front-end";
import { deviceDbAt } from "@usepico/ui-page/testing";
import { showStack } from "@usepico/ui-mobile/pages";
import { StackStore } from "@usepico/ui-mobile/stack-store";
import { todoOver } from "./plugins.ts";

export const stackKey = "/home/a/server/pico/ui/stack";

export const deviceStore = StackStore.layer("/home/a/server/").pipe(
  Layer.provideMerge(KeyValueStore.layerMemory),
);

// The stack store of a host that was just paired: it never saved a stack.
export const freshStack = (prefix = "a/") =>
  StackStore.layer(prefix).pipe(Layer.provide(KeyValueStore.layerMemory));

// The stack store of a phone that saved its stack before, so that nothing opens by itself at the start.
export const savedStack = (prefix = "a/") =>
  StackStore.layer(prefix).pipe(
    Layer.provide(
      Layer.effectDiscard(
        Effect.flatMap(KeyValueStore.KeyValueStore, (kv) => kv.set(`${prefix}pico/ui/stack`, "[]")),
      ).pipe(Layer.provideMerge(KeyValueStore.layerMemory)),
    ),
  );

const width = 400;

export interface Slide {
  readonly page: Element;
  readonly from: string;
  readonly to: string;
  readonly end: () => void;
}

// The slides the pages were asked to make, each running until the test ends it.
export const slides: Array<Slide> = [];
export const state = {
  reducedMotion: false,
  todoHeld: Effect.succeed(true) as Effect.Effect<boolean, never, Scope.Scope>,
  todoMarks: [] as Extract<Plugin, { readonly _tag: "Loaded" }>["marks"],
  // What pico answers when asked whether it has a session: by default it cannot be asked.
  hasSession: (_session: string): Effect.Effect<boolean> => Effect.never,
};

// happy-dom lays nothing out, draws no animation and has no popover.
export const registerStackHooks = () => {
  beforeEach(() => {
    slides.splice(0);
    state.reducedMotion = false;
    state.todoHeld = Effect.succeed(true);
    state.hasSession = () => Effect.never;
    state.todoMarks = [];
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
    window.matchMedia = () => ({ matches: state.reducedMotion }) as MediaQueryList;
    HTMLElement.prototype.showPopover = () => {};
    HTMLElement.prototype.hidePopover = () => {};
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      value: width,
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
  });
};

class SessionList extends Feature.Service<SessionList>()("pico/workspaces-ui/tree", {
  props: Schema.Struct({}),
}) {}

export const settled = (check: () => boolean) =>
  Effect.yieldNow.pipe(Effect.repeat({ until: check, times: 1_000 }));

export const list = { feature: "acme/todo/list", props: {} };
export const item = (id: string) => ({ feature: "acme/todo/item", props: { id } });

// Shows the phone's stack in a fresh document until the returned close, over the device store of the
// caller's context, with the todo fixture and a plugin that lists the session list in its tabs.
export const showWith = <R>(
  built: Effect.Effect<Context.Context<R>, never, Scope.Scope>,
  places?: Context.Service.Shape<typeof PlaceStore>,
) =>
  Effect.gen(function* () {
    const requests = yield* Queue.unbounded<OpenRequest>();
    const sessions = yield* Queue.unbounded<string>();
    const todo = {
      ...(yield* todoOver(requests)),
      commands: [],
      presets: [],
      bar: [],
      hold: Effect.suspend(() => state.todoHeld),
      marks: state.todoMarks,
    };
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
    // What the page told the app and asked of it, in order.
    const said: Array<string> = [];
    yield* showStack(
      {
        bar,
        pages,
        hosts: () => {},
        atRoot: () => Effect.sync(() => (said.push("atRoot"), false)),
        host: Stream.empty,
        openSession: Stream.unwrap(
          Effect.sync(() => (said.push("listens"), Stream.fromQueue(sessions))),
        ),
        hasSession: (session) => state.hasSession(session),
      },
      requests,
      tabs,
    ).pipe(
      Effect.provideService(
        Plugins,
        Plugins.of({ plugins: Stream.make([workspaces, todo]), settled: Effect.void }),
      ),
      Effect.provideContext(drafts as Context.Context<Drafts>),
      places === undefined ? (self) => self : Effect.provideService(PlaceStore, places),
      Scope.provide(scope),
    );
    const shown = () => [...pages.querySelectorAll<HTMLElement>(".pico-tab")];
    const inView = () => shown().filter((page) => !page.inert);
    const button = (label: string) =>
      [...document.querySelectorAll("button")].find(
        (each) => !each.hidden && (each.getAttribute("aria-label") ?? each.textContent) === label,
      );
    const title = () => bar.querySelector("h1")?.textContent;
    const dot = () =>
      bar.querySelector('h1[data-unsaved] [role="img"]')?.getAttribute("aria-label");
    const dotDisplay = () => {
      const found = bar.querySelector(".pico-bar-dot");
      return found === null ? undefined : getComputedStyle(found).display;
    };
    const dotBorder = () => {
      const found = bar.querySelector(".pico-bar-dot");
      return found === null ? undefined : getComputedStyle(found).borderTopWidth;
    };
    const endSlides = () => {
      for (const slide of slides.splice(0)) slide.end();
    };
    return {
      said,
      // The app's bar asks for this session.
      openSession: (session: string) => Queue.offer(sessions, session),
      context: drafts,
      drafts: Context.get(drafts as Context.Context<Drafts>, Drafts),
      pages,
      shown,
      inView,
      button,
      title,
      dot,
      dotDisplay,
      dotBorder,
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
      // The place each page in view was given, as the todo item reads it from Arrivals.
      received: () =>
        inView().map(
          (page) => page.querySelector("article")?.getAttribute("data-received") ?? null,
        ),
      // Asks to open a tab at a place in it, and waits until the page in view has been given that place.
      openAt: (tab: { readonly feature: string; readonly props: unknown }, at: unknown) =>
        Effect.gen(function* () {
          yield* Queue.offer(requests, { ...tab, at, where: "tab", caller: null });
          yield* settled(() =>
            inView().some(
              (page) =>
                page.querySelector("article")?.getAttribute("data-received") === JSON.stringify(at),
            ),
          );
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

export const show = showWith(Layer.build(memoryDrafts()));

// A phone over the places that the device database in file holds, and the drafts of memory. Closing it
// ends what it holds, the way an app that is ended does, and a phone opened on the same file after it finds
// the rows it wrote.
export const showOver = (file: string, pico = "a/") =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void));
    const database = yield* Layer.buildWithScope(Layer.orDie(deviceDbAt(file)), scope);
    const store = yield* Layer.buildWithScope(
      PlacesLive(pico, "0 millis").pipe(
        Layer.provide(
          Layer.succeedContext(
            Context.add(database, Leaving, Leaving.of({ run: () => Effect.void })),
          ),
        ),
      ),
      scope,
    );
    const places = Context.get(store, PlaceStore);
    const phone = yield* showWith(Layer.build(memoryDrafts()), places);
    return {
      ...phone,
      places,
      close: Effect.andThen(
        places.written,
        Effect.andThen(phone.close, Scope.close(scope, Exit.void)),
      ),
    };
  });

export const stored = (check: (json: string) => boolean) =>
  Effect.gen(function* () {
    const store = yield* KeyValueStore.KeyValueStore;
    yield* Effect.andThen(Effect.yieldNow, store.get(stackKey)).pipe(
      Effect.repeat({ until: (json) => json !== undefined && check(json), times: 1_000 }),
    );
  });
