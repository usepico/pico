// Shows the meter of pico/context-window-ui in a happy-dom element the way the window does, over a Daemon
// double whose pico/compaction/context the test feeds and whose link to pico the test cuts.
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import type { ContextUsage } from "@usepico/compaction/api";
import { settled } from "@usepico/composer-ui/testing";
import { SessionId } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed, Entries, Layout, UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, memoryTabs, withLines } from "@usepico/ui/testing";
import type { Window } from "happy-dom";
import contextWindowUi from "@usepico/context-window-ui/ui";
import { Meter } from "@usepico/context-window-ui/api";

export const sessionId = (n: number) => SessionId.make(`01KDVDNA006WS0A7AS7VS1T4T${n}`);

const dom = globalThis as unknown as Window;

const Root = Html.component({
  name: "Root",
  props: Schema.Struct({ session: SessionId }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.div.children(
      h.span.attr("data-before", ""),
      Meter.render(h, {
        key: "meter",
        props: { session: h.props.session },
        fallback: () => h.p("Loading the Feature"),
      }),
      h.span.attr("data-after", ""),
    ),
});

const offline: DaemonFailed = { _tag: "Offline", reason: "pico is away" };

export type Item = ContextUsage | null;

export const daemonDouble = Effect.gen(function* () {
  const feeds = new Map<SessionId, SubscriptionRef.SubscriptionRef<Item | undefined>>();
  const feedOf = Effect.fnUntraced(function* (session: SessionId) {
    const known = feeds.get(session);
    if (known !== undefined) return known;
    const made = yield* SubscriptionRef.make<Item | undefined>(undefined);
    feeds.set(session, made);
    return made;
  });
  let cut = yield* Deferred.make<void>();
  let away = false;
  const subscribed: Array<SessionId> = [];
  const asked: Array<SessionId> = [];
  const interrupted: Array<SessionId> = [];
  let cost: (session: SessionId) => Effect.Effect<number | null, DaemonFailed> = () =>
    Effect.fail({
      _tag: "Failed",
      message: "no plugin provides pico/context-window-ui/cost",
      invalid: true,
    });
  const daemon = Daemon.of({
    call: ((_action: unknown, input: { session: SessionId }) => {
      asked.push(input.session);
      return cost(input.session).pipe(
        Effect.onInterrupt(() => Effect.sync(() => void interrupted.push(input.session))),
      );
    }) as never,
    subscribe: ((_action: unknown, { session }: { session: SessionId }) =>
      Stream.unwrap(
        Effect.gen(function* () {
          if (away) return Stream.fail(offline);
          subscribed.push(session);
          const feed = yield* feedOf(session);
          const broken = cut;
          return SubscriptionRef.changes(feed).pipe(
            Stream.filter((item): item is Item => item !== undefined),
            Stream.merge(
              Stream.fromEffect(Deferred.await(broken)).pipe(
                Stream.flatMap(() => Stream.fail(offline)),
              ),
            ),
          );
        }),
      )) as never,
  });
  return {
    daemon,
    subscribed,
    asked,
    interrupted,
    answerCosts: (answer: typeof cost) => {
      cost = answer;
    },
    send: (session: SessionId, item: Item) =>
      Effect.andThen(feedOf(session), (feed) => SubscriptionRef.set(feed, item)),
    cutLink: Effect.suspend(() => {
      away = true;
      return Deferred.succeed(cut, undefined);
    }),
    restoreLink: Effect.suspend(() => {
      away = false;
      return Effect.map(Deferred.make<void>(), (next) => void (cut = next));
    }),
  };
});

export const show = (double: Effect.Success<typeof daemonDouble>, session: SessionId) =>
  Effect.gen(function* () {
    const services = Layer.mergeAll(
      Layer.succeed(Daemon, double.daemon),
      Layer.succeed(Entries, {
        of: () => Stream.die("the meter reads no entries"),
        latest: () => Stream.die("the meter reads no entry"),
        load: () => Stream.die("the meter loads no entry"),
      }),
      memoryDrafts(),
      memoryCopies(),
      memoryTabs(),
      Layout.toLayer(() => Effect.void),
      Layer.effect(
        UiPlugin.Loaded,
        Effect.map(
          SubscriptionRef.make<UiPlugin.Contributions>({
            handlers: [],
            commands: [],
            sidebars: [],
            tabs: [],
          }),
          (loaded) => ({ changes: SubscriptionRef.changes(loaded), openers: Stream.never }),
        ),
      ),
    ).pipe(withLines);
    const context = yield* Layer.build(contextWindowUi.features.pipe(Layer.provide(services)));
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    const root = yield* BrowserHost.mountEffect(Root, { session }, element as never, {
      head: false,
      key: `root-${Math.random()}`,
    }).pipe(Effect.provideContext(context as never));
    return {
      element,
      switchTo: (to: SessionId) => root.setProps({ session: to }),
      trigger: () => element.querySelector("button"),
      description: () => {
        const id = element.querySelector("button")?.getAttribute("aria-describedby");
        return id == null ? null : (dom.document.getElementById(id)?.textContent ?? null);
      },
      popup: () => element.querySelector("[role='tooltip']")?.textContent ?? null,
    };
  });

export { settled };
