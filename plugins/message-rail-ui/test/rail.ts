// Shows the rail of pico/message-rail-ui in a happy-dom element the way a conversation's place does: a
// root that gives it the session, the rows and the reading position, which the test can change, and
// records what the rail asks the layout to open.
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import { settled } from "@usepico/composer-ui/testing";
import { type Row, rowTypes, SideView } from "@usepico/conversation-ui/api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { Daemon, Entries, Layout, UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, memoryTabs, withLines } from "@usepico/ui/testing";
import type { Window } from "happy-dom";
import { railType } from "../src/api.ts";
import messageRailUi from "../src/ui.ts";

export const session = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1");

const dom = globalThis as unknown as Window;

const Props = SideView(railType).props;

const Root = Html.component({
  name: "Root",
  props: Props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    SideView(railType).render(h, {
      key: "rail",
      props: h.props,
      fallback: () => h.p("Loading the Feature"),
    }),
});

export const user = (seq: number, text: string, images: ReadonlyArray<unknown> = []): Row => ({
  key: `input ${seq}`,
  type: rowTypes.user as Row["type"],
  seqs: [Seq.make(seq)],
  data: { text, ...(images.length === 0 ? {} : { images }) } as never,
});

export const reply = (seq: number): Row => ({
  key: `reply ${seq}`,
  type: rowTypes.assistant as Row["type"],
  seqs: [Seq.make(seq)],
  data: { text: "Hello", at: 0, last: true } as never,
});

export const show = (
  rows: ReadonlyArray<Row>,
  at: number | null = null,
  side: "left" | "right" = "right",
) =>
  Effect.gen(function* () {
    const opened: Array<Parameters<typeof Layout.make>[0]> = [];
    const services = Layer.mergeAll(
      Layer.succeed(
        Daemon,
        Daemon.of({
          call: (() => Effect.never) as never,
          subscribe: (() => Stream.never) as never,
        }),
      ),
      Layer.succeed(Entries, {
        of: () => Stream.die("the rail reads no entries"),
        latest: () => Stream.die("the rail reads no entry"),
        load: () => Stream.die("the rail loads no entry"),
      }),
      memoryDrafts(),
      memoryCopies(),
      memoryTabs(),
      Layout.toLayer((args) => Effect.sync(() => void opened.push(args))),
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
    const context = yield* Layer.build(messageRailUi.features.pipe(Layer.provide(services)));
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    const root = yield* BrowserHost.mountEffect(
      Root,
      { session, side, at: at === null ? null : Seq.make(at), rows },
      element as never,
      { head: false, key: `root-${Math.random()}` },
    ).pipe(Effect.provideContext(context as never));
    return {
      element,
      opened,
      reading: (next: number | null) =>
        Effect.sync(() =>
          root.setProps({ session, side, at: next === null ? null : Seq.make(next), rows }),
        ),
      ticks: () => [...element.querySelectorAll("nav > div:first-child > button")],
      list: () => [...element.querySelectorAll("nav [data-row]")],
      nav: () => element.querySelector("nav"),
    };
  });

// Waits until the check holds and fails the test when it never does, where settled only gives up.
export const holds = (check: () => boolean) =>
  Effect.andThen(
    settled(check),
    Effect.sync(() => {
      if (!check()) throw new Error(`still false: ${check.toString()}`);
    }),
  );

export { settled };
