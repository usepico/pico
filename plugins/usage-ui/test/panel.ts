// Shows the usage item of pico/usage-ui in a happy-dom element the way the footer does, over a Daemon double
// that answers pico/usage-ui/usage and pico/models/list as the test says and counts the calls.
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import { settled } from "@usepico/composer-ui/testing";
import { SessionId, Seq } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed, Entries, Layout, UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, memoryTabs, withLines } from "@usepico/ui/testing";
import type { Window } from "happy-dom";
import usageUi from "@usepico/usage-ui/ui";
import { UsageFooter } from "@usepico/usage-ui/api";

const session = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1");
const seq = Seq.make(7);

const dom = globalThis as unknown as Window;

const Root = Html.component({
  name: "Root",
  props: Schema.Struct({ last: Schema.Boolean }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    UsageFooter.render(h, {
      key: "usage",
      props: { session, seq, text: "A reply", at: 0, last: h.props.last },
      fallback: () => h.p("Loading the Feature"),
    }),
});

export type Answer = DaemonFailed | object;

export const daemonDouble = Effect.gen(function* () {
  const calls: Array<{ action: string; input: unknown }> = [];
  const answer = yield* SubscriptionRef.make<Answer>({ _tag: "NotFound" });
  const daemon = Daemon.of({
    call: ((action: { name: string }, input: unknown) =>
      Effect.gen(function* () {
        calls.push({ action: action.name, input });
        if (action.name === "pico/models/list") return [];
        const now = yield* SubscriptionRef.get(answer);
        return "_tag" in now && (now._tag === "Offline" || now._tag === "Failed")
          ? yield* Effect.fail(now)
          : now;
      })) as never,
    subscribe: (() => Stream.never) as never,
  });
  return {
    daemon,
    calls,
    usageCalls: () => calls.filter(({ action }) => action === "pico/usage-ui/usage"),
    answerWith: (next: Answer) => SubscriptionRef.set(answer, next),
  };
});

export const show = (double: Effect.Success<typeof daemonDouble>, last = true) =>
  Effect.gen(function* () {
    const services = Layer.mergeAll(
      Layer.succeed(Daemon, double.daemon),
      Layer.succeed(Entries, {
        of: () => Stream.die("the item reads no entries"),
        latest: () => Stream.die("the item reads no entry"),
        load: () => Stream.die("the item loads no entry"),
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
    const context = yield* Layer.build(usageUi.features.pipe(Layer.provide(services)));
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    yield* BrowserHost.mountEffect(Root, { last }, element as never, {
      head: false,
      key: `root-${Math.random()}`,
    }).pipe(Effect.provideContext(context as never));
    return {
      element,
      button: () => element.querySelector("button"),
      panel: () => dom.document.querySelector("[role='dialog']"),
      cells: () =>
        [...(dom.document.querySelectorAll("[role='dialog'] tr") ?? [])].map((row) =>
          [...row.children].map((cell) => cell.textContent ?? ""),
        ),
    };
  });

export { settled };
