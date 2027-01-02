// Shows pico/relay-ui's page from its ./ui module in a happy-dom element, over a Daemon double that
// stands for a pico whose relay the test turns on and off, and a clipboard that records what it gets.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Query from "effect/ui/Query";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import { type Device, DeviceId } from "@usepico/devices/api";
import { Phones } from "@usepico/relay-ui/api";
import relayUi from "@usepico/relay-ui/ui";
import { Daemon, type DaemonFailed, Layout, UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, memoryTabs, noEntries, withLines } from "@usepico/ui/testing";
import type { Element as DomElement, Window } from "happy-dom";

type Offer = { readonly link: string; readonly expiresAt: number };

export const phone = (n: number, name: string, pairedAt = 0): Device => ({
  id: DeviceId.make(`01KDVDNA006WS0A7AS7VS1T4T${n}`),
  name,
  pairedAt,
  lastSeenAt: pairedAt,
});

export const failed = (message: string): DaemonFailed => ({ _tag: "Failed", message });
export const offline: DaemonFailed = { _tag: "Offline", reason: "pico/server is not running" };

const Root = Html.component({
  name: "Root",
  props: Schema.Struct({}),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    Phones.render(h, { key: "phones", props: {}, fallback: () => h.p("Loading the Feature") }),
});

type Answer = Exit.Exit<ReadonlyArray<Device>, DaemonFailed>;

export const picoDouble = (phones: ReadonlyArray<Device> | "relay off" | "stopped" = []) => {
  const readers = new Set<Queue.Queue<Answer>>();
  let relayOn = phones !== "relay off";
  // Null while pico is stopped, when a subscription sends nothing and does not fail.
  let answer: Answer | null =
    phones === "stopped" ? null : Exit.succeed(phones === "relay off" ? [] : phones);
  const answers = {
    offer: Effect.succeed({
      link: "usepico://pair?offer=first",
      expiresAt: 600_000,
    }) as Effect.Effect<Offer, DaemonFailed>,
    revoke: Effect.succeed(null) as Effect.Effect<null, DaemonFailed>,
  };
  const calls: Array<string> = [];
  const daemon = Layer.succeed(
    Daemon,
    Daemon.of({
      call: ((action: { readonly name: string }, input: { readonly id?: string }) =>
        Effect.suspend((): Effect.Effect<unknown, DaemonFailed> => {
          if (action.name !== "pico/daemon/plugins")
            calls.push(input.id === undefined ? action.name : `${action.name} ${input.id}`);
          switch (action.name) {
            case "pico/devices/offer":
              return answers.offer;
            case "pico/devices/revoke":
              return answers.revoke;
            case "pico/daemon/plugins":
              return Effect.succeed({
                page: "0".repeat(12),
                plugins: [
                  {
                    package: "@usepico/relay",
                    name: "pico/relay",
                    status: relayOn
                      ? { _tag: "On" }
                      : { _tag: "Off", reason: "off by default", problem: false },
                  },
                ],
              });
            case "pico/devices/devices":
              return answer ?? Effect.fail(offline);
            default:
              return Effect.die(`the double answers no ${action.name}`);
          }
        })) as never,
      subscribe: ((action: { readonly name: string }) =>
        action.name !== "pico/devices/watch"
          ? Stream.die(`the double answers no ${action.name}`)
          : Stream.unwrap(
              Effect.map(
                Effect.acquireRelease(
                  Effect.tap(Queue.unbounded<Answer>(), (reader) => {
                    readers.add(reader);
                    return answer === null ? Effect.void : Queue.offer(reader, answer);
                  }),
                  (reader) => Effect.sync(() => readers.delete(reader)),
                ),
                (reader) => Stream.mapEffect(Stream.fromQueue(reader), (each) => each),
              ),
            )) as never,
    }),
  );
  const say = (next: Answer) =>
    Effect.suspend(() => {
      answer = next;
      return Effect.forEach(readers, (reader) => Queue.offer(reader, next), { discard: true });
    });
  return {
    answers,
    calls,
    // Sends the page this list, as pico/devices/watch does after a change and on each new connection.
    lists: (next: ReadonlyArray<Device>) => say(Exit.succeed(next)),
    // As a restart of pico with pico/relay off does: the same list comes again.
    turnRelayOff: Effect.suspend(() => {
      relayOn = false;
      return say(answer ?? Exit.succeed([]));
    }),
    turnRelayOn: Effect.suspend(() => {
      relayOn = true;
      return say(answer ?? Exit.succeed([]));
    }),
    failWatch: (message: string) => say(Exit.fail(failed(message))),
    layer: relayUi.features.pipe(
      Layer.provide(
        Layer.mergeAll(
          Query.layer(),
          daemon,
          Layout.toLayer(() => Effect.die("the page opens no tab")),
          Layer.succeed(UiPlugin.Loaded, { changes: Stream.never, openers: Stream.never }),
          noEntries,
          memoryDrafts(),
          memoryCopies(),
          memoryTabs(),
        ).pipe(withLines),
      ),
    ),
  };
};

// The test environment's happy-dom window, which the root tsconfig's types leave out.
const dom = globalThis as unknown as Window;

// Lets the page's fibers run, and the test clock move 5 ms, until check holds, or a hundred times.
export const settled = (check: () => boolean = () => false) =>
  Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")).pipe(
    Effect.repeat({ until: check, times: 100 }),
  );

export const show = (built: Layer.Layer<never>) =>
  Effect.gen(function* () {
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    const context = (yield* Layer.build(built)) as Context.Context<Phones>;
    yield* BrowserHost.mountEffect(Root, {}, element as never, { head: false }).pipe(
      Effect.provideContext(context),
    );
    yield* settled();
    const all = (selector: string) => [...element.querySelectorAll(selector)];
    const labelOf = (button: DomElement) => button.getAttribute("aria-label") ?? button.textContent;
    return {
      html: () => element.innerHTML,
      text: () => element.textContent,
      focused: () => {
        const { activeElement } = dom.document;
        return activeElement === null ? null : labelOf(activeElement);
      },
      code: () => element.querySelector('svg[role="img"] path')?.getAttribute("d") ?? null,
      statuses: () => texts(all('[role="status"]')),
      statusElements: () => all('[role="status"]'),
      alerts: () => texts(all('[role="alert"]')),
      phones: () =>
        all('section[aria-label="Paired phones"] li > div:first-child > span:first-child').map(
          ({ textContent }) => textContent,
        ),
      question: () => element.querySelector('[role="group"] > span')?.textContent ?? null,
      settings: () => element.querySelector("pre")?.textContent ?? null,
      buttons: () => all("button").map(labelOf),
      press: (label: string) =>
        Effect.suspend(() => {
          const button = all("button").findLast((each) => labelOf(each) === label);
          if (button === undefined) return Effect.die(`the page has no button ${label}`);
          (button as unknown as { click: () => void }).click();
          return settled();
        }),
    };
  });

const texts = (elements: ReadonlyArray<DomElement>) =>
  elements.map(({ textContent }) => textContent).filter((text) => text !== "");

// Replaces the clipboard until the scope closes. Answers what it was given.
export const clipboard = (write: () => Promise<void> = () => Promise.resolve()) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const written: Array<string> = [];
      const before = Object.getOwnPropertyDescriptor(dom.navigator, "clipboard");
      Object.defineProperty(dom.navigator, "clipboard", {
        configurable: true,
        value: { writeText: (text: string) => (written.push(text), write()) },
      });
      return { written, before };
    }),
    ({ before }) =>
      Effect.sync(() => {
        if (before === undefined) Reflect.deleteProperty(dom.navigator, "clipboard");
        else Object.defineProperty(dom.navigator, "clipboard", before);
      }),
  ).pipe(Effect.map(({ written }) => written));
