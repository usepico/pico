import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import type * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import { Drafts, type ShownTabs } from "@usepico/ui/client";
import { type OpenRequest, type Plugin, Plugins, tellTabs } from "@usepico/ui-page/front-end";
import { makeMenu, offersOf } from "@usepico/ui-page/menu";
import { keepFocus } from "@usepico/ui-page/focus";
import { makeTabRoots } from "@usepico/ui-page/roots";
import { followed } from "@usepico/ui-page/tab";
import { makeTabTitles } from "@usepico/ui-page/titles";
import { StackStore } from "../service/stack-store.ts";
import { makeBar } from "./bar.ts";
import { watchCovered } from "./covered.ts";
import { down, goesBack, moved, none, type Point, progress, type Swipe } from "./edge-swipe.ts";
import { keepPresses } from "./press.ts";
import { makeSlide } from "./slide.ts";
import { back, opened, type Page, restored, type Stack, start, topOf } from "./stack.ts";

// The plugins as the menu lists them on home: without home itself.
const besidesHome = (plugins: ReadonlyArray<Plugin>): ReadonlyArray<Plugin> =>
  plugins.map((plugin) =>
    plugin._tag === "Broken"
      ? plugin
      : {
          ...plugin,
          tabs: plugin.tabs.filter(
            (feature) => feature[Feature.TypeId].name !== start[0].tab.feature,
          ),
        },
  );

// The stack of pages in container under the bar, with the Layout.open requests of plugin components
// carried out on it in order. Every change is saved to the device database, and the saved stack is
// shown at start. shown gets the pages from then on, a closed one among others until it has slid off.
export const showStack = (
  {
    bar: header,
    pages: container,
    hosts,
    atRoot,
    host,
    openSession,
  }: {
    readonly bar: HTMLElement;
    readonly pages: HTMLElement;
    readonly hosts: () => void;
    // Says whether the page is at the bottom of its stack, and answers whether the app has a bar for this host.
    readonly atRoot: (root: boolean) => Effect.Effect<boolean, string>;
    readonly host: Stream.Stream<{
      readonly name: string;
      readonly hostId: string;
      readonly othersNeedYou?: number;
    }>;
    // The sessions to open from the app's bar, already known to exist. Listening is the page's answer that it can open one,
    // so it starts once the stack is there and before the page says where it is.
    readonly openSession: Stream.Stream<string>;
  },
  requests: Queue.Dequeue<OpenRequest>,
  shown: PubSub.PubSub<ShownTabs>,
) =>
  Effect.gen(function* () {
    const roots = yield* makeTabRoots;
    yield* keepFocus;
    const store = yield* StackStore;
    const drafts = yield* Drafts;
    const { plugins } = yield* Plugins;
    const run = yield* FiberSet.makeRuntime<never, unknown, never>();
    const slide = makeSlide();
    const menu = makeMenu(header);

    // Ids are never reused, so a closed page's content cannot come back under a new page.
    let made = 0;
    const newId = () => {
      made += 1;
      return `page-${made}`;
    };

    let stack: Stack = start;
    let swipe: Swipe = none;
    // The closed page that still slides off the screen.
    let leaving: Page | undefined;

    const elementOf = (page: Page) => roots.elementOf(page.id);

    const bar = makeBar(header, {
      back: () => goTo(back(stack)),
      hosts,
      menu: (button) =>
        menu.show(button, (make) =>
          run(
            Effect.map(make([topOf(stack).tab]), (tab) =>
              open({ ...tab, where: "tab", caller: null }),
            ),
          ),
        ),
    });

    const titles = new Map<string, string>();
    const unsaved = new Set<string>();
    let reported: boolean | undefined;
    // Whether the app answered that it shows a bar over this page. The page at the bottom of the stack keeps clear of it, and
    // no other page does, so that opening a page never changes the layout of one.
    let barred = false;
    const covered = yield* watchCovered(() => report());
    const clearBar = () => {
      const first = stack[0];
      if (first !== undefined) elementOf(first).classList.toggle("pico-barred", barred);
    };
    const report = () => {
      const root = stack.length === 1 && !covered();
      if (root === reported) return;
      reported = root;
      run(
        atRoot(root).pipe(
          Effect.match({
            onSuccess: (has) => {
              barred = has;
              bar.hostsButton(!has);
              clearBar();
            },
            onFailure: () => bar.hostsButton(true),
          }),
        ),
      );
    };
    const showBar = () => {
      bar.show(stack, titles.get(topOf(stack).id) ?? "", unsaved.has(topOf(stack).id));
      report();
    };
    const tabTitles = yield* makeTabTitles(
      (id, title) => {
        titles.set(id, title);
        showBar();
      },
      (id, mark) => {
        if (mark === null) unsaved.delete(id);
        else unsaved.add(id);
        showBar();
      },
      (feature) => feature.split("/").at(-1) ?? "",
    );

    const giveTouchesToTop = (pages: Stack) => {
      const top = topOf(stack);
      for (const page of pages) elementOf(page).inert = page !== top;
    };

    const tell = () => {
      const near = stack.toReversed().map(({ tab }) => tab);
      tellTabs(shown, {
        near,
        panel: near,
        others: leaving === undefined ? [] : [leaving.tab],
        sidebar: null,
      });
    };

    const settle = () => {
      leaving = undefined;
      const top = topOf(stack);
      const elements = new Set<Element>(stack.map(elementOf));
      for (const element of container.querySelectorAll(".pico-tab"))
        if (!elements.has(element)) element.remove();
      for (const page of stack) elementOf(page).classList.toggle("pico-covered", page !== top);
      const live = (id: string) => [...stack, leaving].some((page) => page?.id === id);
      run(roots.keepOnly(live));
      tabTitles.keepOnly(live);
      for (const id of titles.keys()) if (!live(id)) titles.delete(id);
      tell();
    };

    const swiped = () => ({ top: elementOf(topOf(stack)), under: elementOf(topOf(back(stack))) });

    // Shows next. The page in view slides off when it closes and uncovers another, from where the finger
    // left it, and a new page slides in over it.
    const goTo = (next: Stack, from?: number) => {
      if (swipe._tag === "Dragging") slide.clear(swiped());
      swipe = none;
      slide.finish();
      const before = stack;
      const [old, top] = [topOf(before), topOf(next)];
      stack = next;
      if (old === top) return;
      for (const page of next)
        if (!before.includes(page)) {
          container.append(elementOf(page));
          run(roots.show(page.id, page.tab));
          tabTitles.show(page.id, page.tab);
        }
      giveTouchesToTop(before);
      store.save(next.slice(1).map(({ tab }) => tab));
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      showBar();
      if (next.includes(old))
        slide.move(
          { top: elementOf(top), under: elementOf(old) },
          { from: 1, to: 0, ended: settle },
        );
      else if (before.includes(top)) {
        leaving = old;
        tell();
        slide.move(
          { top: elementOf(old), under: elementOf(top) },
          { from: from ?? 0, to: 1, ended: settle },
        );
      } else settle();
    };

    const open = (request: OpenRequest) => {
      goTo(opened(stack, request, newId()));
      if (request.at !== undefined) roots.arrive(topOf(stack).id, request.at);
    };

    const pointOf = (event: TouchEvent): Point | undefined => {
      const touch = event.touches[0];
      return touch === undefined
        ? undefined
        : { x: touch.clientX, y: touch.clientY, at: event.timeStamp };
    };
    const letGo = (event: TouchEvent) => {
      const ended = swipe;
      swipe = none;
      if (ended._tag !== "Dragging") return;
      const width = container.clientWidth;
      const from = progress(ended, width);
      if (event.type === "touchend" && goesBack(ended, { width, at: event.timeStamp }))
        goTo(back(stack), from);
      else slide.move(swiped(), { from, to: 0, ended: settle });
    };
    container.addEventListener(
      "touchstart",
      (event) => {
        const point = pointOf(event);
        if (point === undefined || stack.length < 2) return;
        // A second finger ends the swipe of the first.
        if (event.touches.length > 1) return letGo(event);
        slide.finish();
        swipe = down(point);
      },
      { passive: true },
    );
    container.addEventListener(
      "touchmove",
      (event) => {
        const point = pointOf(event);
        if (point === undefined) return;
        swipe = moved(swipe, point);
        if (swipe._tag !== "Dragging") return;
        event.preventDefault();
        slide.place(swiped(), progress(swipe, container.clientWidth));
      },
      { passive: false },
    );
    container.addEventListener("touchend", letGo);
    container.addEventListener("touchcancel", letGo);
    keepPresses(container, run);

    const loaded = yield* store.load;
    stack = restored(loaded.tabs, newId);
    for (const page of stack) {
      container.append(elementOf(page));
      yield* roots.show(page.id, page.tab);
      tabTitles.show(page.id, page.tab);
    }
    yield* Effect.forkScoped(
      Stream.runForEach(openSession, (session) =>
        Effect.sync(() =>
          open({
            feature: "pico/conversation-ui/conversation",
            props: { session },
            where: "tab",
            caller: null,
          }),
        ),
      ),
      { startImmediately: true },
    );
    showBar();
    giveTouchesToTop(stack);
    settle();

    yield* Effect.forkScoped(Stream.runForEach(host, (self) => Effect.sync(() => bar.host(self))));
    yield* Effect.forkScoped(
      Effect.forever(
        Effect.flatMap(Queue.take(requests), (request) => Effect.sync(() => open(request))),
      ),
    );
    // A page of a draft that moved to another id shows the draft at its new id, also when the app was
    // closed between the move and the write of the stack.
    yield* Effect.forkScoped(
      Stream.runForEach(drafts.moves, ({ from, to }) =>
        Effect.gen(function* () {
          const pages = stack.map((page) => ({ page, tab: followed(page.tab, from, to) }));
          if (pages.every(({ tab }) => tab === undefined)) return;
          const [first, ...rest] = pages.map(({ page, tab }) =>
            tab === undefined ? page : { id: page.id, tab },
          );
          if (first === undefined) return;
          stack = [first, ...rest];
          for (const { page, tab } of pages) {
            if (tab === undefined) continue;
            tabTitles.show(page.id, tab);
            yield* roots.show(page.id, tab);
          }
          store.save(stack.slice(1).map(({ tab }) => tab));
          tell();
        }),
      ),
    );
    // A host whose stack was never saved is one that was just paired: it opens on a new session, once its plugin offers one.
    let fresh = !loaded.saved;
    const showOffer = ({ plugins, openers }: Parameters<typeof menu.update>[0]) => {
      menu.update({ plugins: besidesHome(plugins), openers });
      const opener = openers.find(({ label }) => label === "New session");
      if (!fresh || opener === undefined) return;
      fresh = false;
      if (stack.length > 1) return;
      run(
        Effect.map(opener.open([topOf(stack).tab]), (tab) =>
          open({ ...tab, where: "tab", caller: null }),
        ),
      );
    };
    // Each list reaches the pages ahead of the openers, or a page would be built twice.
    const shownLists = Stream.tap(plugins, (list) =>
      Effect.andThen(
        Effect.sync(() => {
          showOffer({ plugins: list, openers: [] });
          tabTitles.showPlugins(list);
        }),
        roots.showPlugins(list),
      ),
    );
    yield* Effect.forkScoped(
      Stream.runForEach(offersOf(shownLists), (offer) => Effect.sync(() => showOffer(offer))),
    );
  });
