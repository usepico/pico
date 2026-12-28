// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import type { ShownTab } from "@usepico/ui/client";
import type { OpenRequest, Plugin } from "@usepico/ui-page/front-end";
import {
  deviceStore,
  entriesIn,
  hello,
  pick,
  settled,
  showWith,
  shownIn,
  stored,
  todoList,
} from "../../../test/spaces.ts";

const greeting = (name: string) => ({ feature: hello, props: { name, times: "1" } });
const todos = { feature: todoList, props: {} };

// The window over acme/todo, which calls its list Todos, and acme/greet, whose tabs are called what words
// says for their props.
const titled = Effect.gen(function* () {
  const words = yield* SubscriptionRef.make("Hello");
  const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
  const window = yield* showWith(() => Stream.fromQueue(lists));
  const plugins = window.plugins.map((plugin): Plugin =>
    plugin._tag === "Broken"
      ? plugin
      : plugin.plugin === "acme/todo"
        ? { ...plugin, titles: [{ key: `feature/${todoList}`, menu: "Todos", of: "Todos" }] }
        : {
            ...plugin,
            titles: [
              {
                key: `feature/${hello}`,
                menu: null,
                of: (props) =>
                  Stream.map(
                    SubscriptionRef.changes(words),
                    (word) => `${word} ${(props as { readonly name: string }).name}`,
                  ),
              },
            ],
          },
  );
  const ask = (tab: ShownTab, where: OpenRequest["where"]) =>
    Queue.offer(window.requests, { ...tab, where, caller: null });
  const panels = () => shownIn(window.container).panels;
  const shows = (expected: ReturnType<typeof panels>) =>
    Effect.gen(function* () {
      yield* settled(() => JSON.stringify(panels()) === JSON.stringify(expected));
      expect(panels()).toStrictEqual(expected);
    });
  return {
    ...window,
    load: Queue.offer(lists, plugins),
    unload: Queue.offer(lists, []),
    say: (word: string) => SubscriptionRef.set(words, word),
    ask,
    shows,
  };
});

describe("the titles of the window's tabs", () => {
  it.effect(
    "are what their plugins call them, in every Space and also after a replace, are saved with the layout, and show from the start of the next window, also while no plugin is there",
    () =>
      Effect.gen(function* () {
        const first = yield* titled;
        const labels = new Set<string>();
        const observer = new MutationObserver(() => {
          for (const tab of first.container.querySelectorAll(".dv-tab"))
            labels.add(tab.getAttribute("aria-label") ?? "");
        });
        observer.observe(first.container, { subtree: true, childList: true, attributes: true });
        yield* first.load;
        yield* first.ask(greeting("Ada"), "tab");
        yield* first.ask(todos, "tab");
        yield* first.shows([["Hello Ada", "Todos"]]);
        yield* first.ask(greeting("Eve"), "reuse");
        yield* first.shows([["Hello Eve", "Todos"]]);
        yield* first.ask(greeting("Bob"), "space");
        yield* first.shows([["Hello Bob"]]);
        yield* first.say("Bye");
        yield* first.shows([["Bye Bob"]]);
        expect([...labels].filter((label) => label.startsWith("acme/"))).toStrictEqual([]);
        observer.disconnect();
        yield* stored((json) => json.includes("Bye Bob") && json.includes("Bye Eve"));
        yield* first.close;

        const second = yield* titled;
        yield* second.shows([["Bye Bob"]]);
        yield* second.unload;
        yield* settled(() => false);
        yield* second.shows([["Bye Bob"]]);
        yield* second.load;
        yield* second.shows([["Hello Bob"]]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "are the names of their Features once the plugins are there without theirs, when the last window saved them blank or as Loading…",
    () =>
      Effect.gen(function* () {
        const first = yield* titled;
        yield* first.ask(greeting("Ada"), "tab");
        yield* first.shows([[""]]);
        yield* stored((json) => json.includes("Ada"));
        yield* first.close;

        const second = yield* titled;
        yield* second.shows([[""]]);
        yield* TestClock.adjust("1 second");
        yield* second.shows([["Loading…"]]);
        yield* stored((json) => json.includes("Loading…"));
        yield* second.close;

        const third = yield* titled;
        yield* third.shows([["Loading…"]]);
        yield* third.unload;
        yield* third.shows([[hello]]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "name a Feature with one title for all its tabs in the + menu, and in the sidebar's menu and above it, from the start of the next window on, and leave the name of one whose tabs differ",
    () =>
      Effect.gen(function* () {
        const first = yield* titled;
        yield* first.load;
        yield* settled(() => false);
        const { container } = first;
        const click = (label: string) =>
          container.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.click();
        click("Open a tab");
        expect(entriesIn(container)).toStrictEqual(["Todos", hello]);
        click("Toggle sidebar");
        expect(entriesIn(container)).toStrictEqual(["Todos", hello]);
        pick(container, hello);
        const header = (window: HTMLElement) =>
          window.querySelector(".pico-sidebar button.pico-sidebar-name")?.textContent;
        expect(header(container)).toBe(hello);
        container.querySelector<HTMLElement>(".pico-sidebar button.pico-sidebar-name")?.click();
        pick(container, "Todos");
        expect(header(container)).toBe("Todos");
        yield* stored((json) => json.includes('"Todos"'));
        yield* first.close;

        const second = yield* titled;
        yield* settled(() => header(second.container) === "Todos");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});
