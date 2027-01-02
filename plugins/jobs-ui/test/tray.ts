// Shows the Composer of pico/composer-ui with the tray of pico/jobs-ui in a happy-dom element the way
// the window does, over a Daemon whose pico/jobs/pending the test fills, whose pico/shell/tail it feeds,
// and whose cancels and child lookups it records and answers, and over a Layout that records the tabs
// the tray opens.
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Query from "effect/ui/Query";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import { Composer } from "@usepico/composer-ui/api";
import { composerUi, sendDouble } from "@usepico/composer-ui/testing";
import { type Job, JobId } from "@usepico/jobs/api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed, Entries, Layout, UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, memoryTabs } from "@usepico/ui/testing";
import jobsUi from "@usepico/jobs-ui/ui";
import type { Element as DomElement, Window } from "happy-dom";

const session = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1");
const dom = globalThis as unknown as Window;

export const jobId = (n: number) =>
  JobId.make(`01KDVDNAZ9GMVY4WD7SY5WW${String(n).padStart(3, "0")}`);

export const job = (
  n: number,
  owner: string,
  title: string,
  state: Job["state"] = "running",
): Job => ({
  id: jobId(n),
  session,
  owner: owner as Job["owner"],
  title,
  cancel: `${owner}/stop` as Job["cancel"],
  state,
  started: 0,
  start: Seq.make(0),
  ended: state === "running" ? null : 1_000,
});

const Root = Html.component({
  name: "Root",
  props: Schema.Struct({ session: SessionId }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    Composer.render(h, {
      key: "composer",
      props: { session: h.props.session },
      fallback: () => h.p("Loading the Feature"),
    }),
});

export interface Tail {
  readonly command?: string;
  readonly lines: ReadonlyArray<string>;
}

interface Opened {
  readonly feature: string;
  readonly props: unknown;
  readonly where: string;
}

class FakeResizeObserver {
  static readonly watching = new Set<FakeResizeObserver>();
  readonly callback: (entries: Array<unknown>) => void;
  constructor(callback: (entries: Array<unknown>) => void) {
    this.callback = callback;
  }
  observe() {
    FakeResizeObserver.watching.add(this);
  }
  disconnect() {
    FakeResizeObserver.watching.delete(this);
  }
  unobserve() {}
  width(width: number) {
    this.callback([{ contentRect: { width } }]);
  }
}

const sight = { hidden: false };

const fakeResizeObserver = () => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = FakeResizeObserver;
  FakeResizeObserver.watching.clear();
  sight.hidden = false;
  (dom.HTMLElement.prototype as unknown as Record<string, unknown>)["checkVisibility"] = () =>
    !sight.hidden;
  Reflect.deleteProperty(dom.document, "visibilityState");
};

// A tab or Space hides the page, which changes an attribute of an ancestor of the tray, or shows it again.
export const tabShown = (element: DomElement, shown: boolean) =>
  Effect.sync(() => {
    sight.hidden = !shown;
    element.toggleAttribute("hidden", !shown);
  });

// Another page covers the page, as on the phone: the page is made inert, which no visibility check reports.
export const pageCovered = (element: DomElement, covered: boolean) =>
  Effect.sync(() => element.toggleAttribute("inert", covered));

// The window is hidden, as when it is minimized, or shown again.
export const windowShown = (shown: boolean) =>
  Effect.sync(() => {
    Object.defineProperty(dom.document, "visibilityState", {
      get: () => (shown ? "visible" : "hidden"),
      configurable: true,
    });
    dom.document.dispatchEvent(new dom.Event("visibilitychange"));
  });

// Tells every tray in the window that it is this wide.
export const widthOf = (width: number) =>
  Effect.sync(() => {
    for (const watch of FakeResizeObserver.watching) watch.width(width);
  });

export const daemonDouble = Effect.gen(function* () {
  const held = yield* SubscriptionRef.make<ReadonlyArray<Job>>([]);
  const { call, ...sends } = sendDouble();
  const subscribed = new Map<string, Queue.Queue<Tail>>();
  const tailsOpened: Array<string> = [];
  const cancelled: Array<{ readonly job: string; readonly session: string }> = [];
  const cancelAnswers: Array<DaemonFailed | "ok"> = [];
  const childAnswers: Array<DaemonFailed | string | null> = [];
  const opened: Array<Opened> = [];
  const daemon = Daemon.of({
    call: ((action: { readonly name: string }, input: never) => {
      if (action.name === "pico/jobs/cancel") {
        cancelled.push(input);
        const next = cancelAnswers.shift() ?? "ok";
        return next === "ok" ? Effect.succeed({}) : Effect.fail(next);
      }
      if (action.name === "pico/sessions/child") {
        const next = childAnswers.shift() ?? null;
        return typeof next === "object" && next !== null ? Effect.fail(next) : Effect.succeed(next);
      }
      return (call as typeof Daemon.Service.call)(action as never, input);
    }) as never,
    subscribe: ((action: { readonly name: string }, input: { readonly job?: string }) => {
      if (action.name === "pico/jobs/pending") return SubscriptionRef.changes(held);
      if (action.name === "pico/shell/tail")
        return Stream.unwrap(
          Effect.gen(function* () {
            const id = input.job ?? "";
            const queue = yield* Queue.unbounded<Tail>();
            subscribed.set(id, queue);
            tailsOpened.push(id);
            return Stream.fromQueue(queue).pipe(
              Stream.ensuring(
                Effect.sync(() => {
                  if (subscribed.get(id) === queue) subscribed.delete(id);
                }),
              ),
            );
          }),
        );
      if (action.name === "pico/loop/states") return Stream.concat(Stream.make([]), Stream.never);
      return Stream.die(`the tray follows no ${action.name}`);
    }) as never,
  });
  const entries = Entries.of({
    of: () => Stream.never,
    latest: () => Stream.never,
    load: () => Stream.never,
  });
  return {
    ...sends,
    daemon,
    entries,
    opened,
    cancelled,
    // The ids of the jobs whose pico/shell/tail is subscribed now, and every one that was, in order.
    tails: () => [...subscribed.keys()],
    tailsOpened,
    show: (jobs: ReadonlyArray<Job>) => SubscriptionRef.set(held, jobs),
    feed: (id: string, item: Tail) => {
      const queue = subscribed.get(id);
      return queue === undefined ? Effect.die(`no tail of ${id}`) : Queue.offer(queue, item);
    },
    answerCancelNext: (answer: DaemonFailed | "ok") =>
      Effect.sync(() => void cancelAnswers.push(answer)),
    answerChildNext: (answer: DaemonFailed | string | null) =>
      Effect.sync(() => void childAnswers.push(answer)),
  };
});

export const open = (double: Effect.Success<typeof daemonDouble>) =>
  Effect.gen(function* () {
    fakeResizeObserver();
    const all = [composerUi, jobsUi];
    const loaded = yield* SubscriptionRef.make<UiPlugin.Contributions>({
      handlers: all.flatMap(({ api, hooks }) =>
        hooks.map((handler) => ({ ...handler, plugin: api.name })),
      ),
      commands: [],
      sidebars: [],
      tabs: [],
    });
    const services = Layer.mergeAll(
      Query.layer(),
      Layer.succeed(Daemon, double.daemon),
      Layer.succeed(Entries, double.entries),
      memoryDrafts(),
      memoryCopies(),
      memoryTabs(),
      Layout.toLayer((args) =>
        Effect.sync(() => {
          double.opened.push({
            feature: args.feature,
            props: args.props,
            where: args.where,
          });
        }),
      ),
      Layer.succeed(UiPlugin.Loaded, {
        changes: SubscriptionRef.changes(loaded),
        openers: Stream.never,
      }),
    );
    const context = yield* Layer.build(
      Layer.merge(
        composerUi.features.pipe(Layer.provide(services)),
        jobsUi.features.pipe(Layer.provide(services)),
      ),
    );
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    yield* BrowserHost.mountEffect(Root, { session }, element as never, {
      head: false,
      key: `root-${Math.random()}`,
    }).pipe(Effect.provideContext(context as never));
    return element;
  });

export const click = (target: DomElement | null) => {
  if (target === null) throw new Error("nothing to click");
  (target as unknown as { click: () => void }).click();
};

const rowsOf = (element: DomElement) => [
  ...element.querySelectorAll("section[aria-label='Running jobs'] > div > div"),
];

export const rows = (element: DomElement) =>
  rowsOf(element).map((row) => {
    const line = row.querySelector("button");
    return {
      name: line?.querySelector("b")?.textContent ?? "",
      time: line?.querySelector("time")?.textContent ?? "",
      expanded: line?.getAttribute("aria-expanded") ?? null,
    };
  });

export const lineButton = (element: DomElement, name: string) =>
  [...element.querySelectorAll("section[aria-label='Running jobs'] button")].find(
    (button) => button.querySelector("b")?.textContent === name,
  ) ?? null;

export const buttonNamed = (element: DomElement, name: string) =>
  [...element.querySelectorAll("button")].find((button) => button.textContent === name) ?? null;

export const tailText = (element: DomElement) =>
  [...element.querySelectorAll("[aria-label='Latest output'] p")].map(
    (line) => line.textContent ?? "",
  );

export const commandText = (element: DomElement) =>
  element.querySelector("section[aria-label='Running jobs'] code")?.textContent ?? null;

export const alertText = (element: DomElement) =>
  element.querySelector("section[aria-label='Running jobs'] [role='alert']")?.textContent ?? null;

export const summaryOf = (element: DomElement) => {
  const buttons = [...element.querySelectorAll("section[aria-label='Running jobs'] > button")];
  const [line] = buttons;
  return line === undefined
    ? null
    : {
        text: line.querySelector("b")?.textContent ?? "",
        expanded: line.getAttribute("aria-expanded"),
      };
};

export { settled } from "@usepico/composer-ui/testing";
