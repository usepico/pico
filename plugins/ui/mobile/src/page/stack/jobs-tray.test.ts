// @vitest-environment happy-dom
import { Seq } from "@usepico/transcript/api";
import { beforeEach, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import * as Query from "effect/ui/Query";
import composerUi from "@usepico/composer-ui/ui";
import conversationUi from "@usepico/conversation-ui/ui";
import { s1 } from "@usepico/conversation-ui/testing";
import { type Job, JobId } from "@usepico/jobs/api";
import jobsUi from "@usepico/jobs-ui/ui";
import modelsUi from "@usepico/models-ui/ui";
import { Daemon, UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, noEntries, withLines } from "@usepico/ui/testing";
import { showStack } from "@usepico/ui-mobile/pages";
import {
  LayoutLive,
  type OpenRequest,
  type Plugin,
  Plugins,
  shownTabs,
  TabsLive,
} from "@usepico/ui-page/front-end";
import { Workspace } from "@usepico/workspaces/api";
import workspacesUi from "@usepico/workspaces-ui/ui";
import { savedStack } from "../../../test/stack.ts";

const demo = Schema.decodeSync(Workspace)({
  id: "01KDVDNA006WS0A7AS7VS1W0W1",
  name: "demo",
  projects: ["/tmp/demo"],
  archived: false,
});
const child = "01KDVDNA006WS0A7AS7VS1T4C1";

const job = (n: number, owner: string, title: string): Job => ({
  id: JobId.make(`01KDVDNAZ9GMVY4WD7SY5WW00${n}`),
  session: s1,
  owner: owner as Job["owner"],
  title,
  cancel: `${owner}/stop` as Job["cancel"],
  state: "running",
  started: 0,
  start: Seq.make(0),
  ended: null,
});
const tests = job(1, "pico/shell", "Run the slow test suite");
const review = job(2, "pico/sessions", "Review the migration");

const observers = new Set<{ readonly width: (width: number) => void }>();

beforeEach(() => {
  HTMLElement.prototype.showPopover = () => {};
  HTMLElement.prototype.hidePopover = () => {};
  window.matchMedia = () => ({ matches: true }) as never;
  Element.prototype.animate = () => ({ onfinish: null, cancel: () => {} }) as never;
  observers.clear();
  (HTMLElement.prototype as unknown as Record<string, unknown>)["checkVisibility"] = () => true;
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    readonly callback: (entries: Array<unknown>) => void;
    constructor(callback: (entries: Array<unknown>) => void) {
      this.callback = callback;
    }
    observe() {
      observers.add(this as never);
    }
    disconnect() {
      observers.delete(this as never);
    }
    width(width: number) {
      this.callback([{ contentRect: { width } }]);
    }
  };
});

const settled = (check: () => boolean) =>
  Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")).pipe(
    Effect.repeat({ until: check, times: 1_000 }),
  );

const phone = Effect.gen(function* () {
  const requests = yield* Queue.unbounded<OpenRequest>();
  const tabs = yield* shownTabs;
  const jobs = yield* SubscriptionRef.make<ReadonlyArray<Job>>([]);
  const tails = new Map<string, Queue.Queue<{ command?: string; lines: ReadonlyArray<string> }>>();
  const opened: Array<string> = [];
  const daemon = Layer.succeed(Daemon, {
    call: ({ name }: { readonly name: string }) =>
      name === "pico/sessions/child" ? Effect.succeed(child) : Effect.succeed([]),
    subscribe: ({ name }: { readonly name: string }, input: { readonly job?: string }) => {
      if (name === "pico/workspaces/watch") return Stream.make([demo]);
      if (name === "pico/sessions/children") return Stream.make([]);
      if (name === "pico/jobs/pending") return SubscriptionRef.changes(jobs);
      if (name === "pico/shell/tail")
        return Stream.unwrap(
          Effect.gen(function* () {
            const id = input.job ?? "";
            const queue = yield* Queue.unbounded<{
              command?: string;
              lines: ReadonlyArray<string>;
            }>();
            tails.set(id, queue);
            opened.push(id);
            return Stream.fromQueue(queue).pipe(
              Stream.ensuring(Effect.sync(() => void tails.delete(id))),
            );
          }),
        );
      return name === "pico/titles/list"
        ? Stream.make([
            { session: s1, title: "Harbor" },
            { session: child, title: "Review the migration" },
          ])
        : Stream.make([s1, child]);
    },
  } as never);
  const uis = [workspacesUi, conversationUi, composerUi, modelsUi, jobsUi];
  const drafts = yield* Layer.build(memoryDrafts());
  const services = Layer.mergeAll(
    Query.layer(),
    daemon,
    noEntries,
    memoryCopies(),
    Layer.succeedContext(drafts),
    LayoutLive(requests),
    TabsLive(tabs),
    Layer.succeed(UiPlugin.Loaded, {
      changes: Stream.make({
        handlers: uis.flatMap(({ api, hooks }) =>
          hooks.map((handler) => ({ ...handler, plugin: api.name })),
        ),
        commands: [],
        sidebars: [],
        tabs: [],
      }).pipe(Stream.concat(Stream.never)),
      openers: Stream.never,
    }),
  ).pipe(withLines);
  const plugins = yield* Effect.forEach(uis, (ui) =>
    Effect.map(Layer.build(ui.features.pipe(Layer.provide(services))), (context): Plugin => ({
      _tag: "Loaded",
      plugin: ui.api.name,
      id: "a".repeat(64),
      context,
      replaces: Context.empty(),
      tabs: ui.tabs,
      openers: ui.openers.pipe(Stream.provide(services)),
      sidebars: ui.sidebars,
      titles: ui.titles.map(({ key, of }) => ({
        key,
        of:
          typeof of === "string"
            ? of
            : (props: unknown) => of(props).pipe(Stream.provide(services)),
      })),
      marks: [],
      hooks: ui.hooks,
      stylesheet: "",
      commands: [],
      presets: [],
      bar: [],
      hold: Effect.succeed(true),
    })),
  );
  const [bar, pages] = [document.createElement("header"), document.createElement("main")];
  document.body.replaceChildren(bar, pages);
  yield* showStack(
    {
      bar,
      pages,
      hosts: () => {},
      atRoot: () => Effect.succeed(false),
      host: Stream.empty,
      openSession: Stream.empty,
      hasSession: () => Effect.never,
    },
    requests,
    tabs,
  ).pipe(
    Effect.provideService(
      Plugins,
      Plugins.of({ plugins: Stream.make(plugins), settled: Effect.void }),
    ),
    Effect.provideContext(drafts),
  );
  return { bar, pages, jobs, tails, opened };
});

const store = savedStack();

const lineOf = (pages: HTMLElement, name: string) =>
  [...pages.querySelectorAll<HTMLElement>("section[aria-label='Running jobs'] button")].find(
    (button) => button.querySelector("b")?.textContent === name,
  );

it.effect(
  "the tray on the phone's session page loads a shell row only when it is opened, as the window does, folds the jobs into one line at phone width, and opens a child's conversation as a page",
  () =>
    Effect.gen(function* () {
      const { bar, pages, jobs, tails, opened } = yield* phone;
      const opener = () =>
        [...bar.ownerDocument.querySelectorAll("button")].find(
          (each) => each.textContent === "Harbor",
        );
      yield* settled(() => opener() !== undefined);
      opener()?.click();
      yield* settled(() => pages.querySelector("[data-message-field]") !== null);
      expect(pages.querySelector("section[aria-label='Running jobs']")).toBeNull();

      yield* SubscriptionRef.set(jobs, [tests]);
      yield* settled(() => lineOf(pages, tests.title) !== undefined);
      yield* settled(() => false);
      expect(opened).toStrictEqual([]);
      lineOf(pages, tests.title)?.click();
      yield* settled(() => tails.size === 1);
      const [queue] = tails.values();
      yield* Queue.offer(
        queue as Queue.Queue<{ lines: ReadonlyArray<string> }>,
        {
          command: "bun run test:large",
          lines: ["a", "b"],
        } as never,
      );
      yield* settled(() => pages.querySelector("section[aria-label='Running jobs'] code") !== null);
      expect(pages.querySelector("section[aria-label='Running jobs'] code")?.textContent).toBe(
        "bun run test:large",
      );
      expect(opened).toStrictEqual([tests.id]);

      yield* SubscriptionRef.set(jobs, [tests, review]);
      yield* Effect.sync(() => {
        for (const observer of observers) observer.width(390);
      });
      yield* settled(
        () => pages.querySelector("section[aria-label='Running jobs'] > button") !== null,
      );
      expect(tails.size).toBe(1);
      const summary = pages.querySelector<HTMLElement>(
        "section[aria-label='Running jobs'] > button",
      );
      expect(summary?.textContent).toContain("2 running");
      expect(lineOf(pages, tests.title)).toBeDefined();
      summary?.click();
      yield* settled(() => lineOf(pages, review.title) !== undefined);
      lineOf(pages, review.title)?.click();
      yield* settled(() => pages.querySelector(`[aria-label="Session ${child}"]`) !== null);
      expect(pages.querySelector(`[aria-label="Session ${child}"]`)).not.toBeNull();
      yield* settled(() => tails.size === 0);
      expect(tails.size).toBe(0);
      const back = [...bar.querySelectorAll("button")].find(
        (each) => each.getAttribute("aria-label") === "Back" && !each.hidden,
      );
      back?.click();
      yield* settled(() => tails.size === 1);
      expect(opened).toStrictEqual([tests.id, tests.id]);
      expect(pages.querySelector("section[aria-label='Running jobs'] code")?.textContent).toBe(
        "bun run test:large",
      );
    }).pipe(Effect.provide(store), Effect.scoped),
);
