// Shows the Composer of pico/composer-ui with the card of pico/ask in a happy-dom element the way
// the window does, over a double of the window's Entries, which the test fills, and a Daemon whose
// pico/ask/answer the test answers and whose pico/loop/send it records.
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Query from "effect/ui/Query";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import { Composer } from "@usepico/composer-ui/api";
import { composerUi, fieldText, sendDouble, typeInto } from "@usepico/composer-ui/testing";
import { warningsInto } from "@usepico/kernel/testing";
import { Entry, SessionId } from "@usepico/transcript/api";
import { Daemon, Entries, Layout, UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, memoryTabs } from "@usepico/ui/testing";
import askUi from "@usepico/ask/ui";
import type { Element as DomElement, HTMLInputElement, Window } from "happy-dom";

export const session = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1");
export const other = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T2");

export const dom = globalThis as unknown as Window;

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

interface Answered {
  readonly session: string;
  readonly ask: number;
  readonly answers: ReadonlyArray<unknown>;
}

type Reply =
  | { readonly _tag: "Sent"; readonly seq: number }
  | { readonly _tag: "Refused"; readonly reason: string; readonly message: string }
  | { readonly _tag: "Offline"; readonly reason: string };

let seq = 0;
const entry = (kind: string, data: Schema.Json, key: string | null = null, on = session) =>
  Schema.decodeSync(Entry)({ seq: ++seq, session: on, at: 0, kind, key, data });

export const asking = (questions: ReadonlyArray<Schema.Json>, replaced = false, on = session) =>
  entry("pico/ask/ask", { questions, replaced }, `0:call_${seq + 1}`, on);

export const said = (text: string) =>
  entry(
    "input",
    { from: "pico/server", text },
    `01KDVDNAZ9GMVY4WD7SY5WW${String(seq).padStart(3, "0")}`,
  );

export const noticed = (text: string) =>
  entry(
    "input",
    { from: "pico/jobs", text, notice: true },
    `01KDVDNAZ9GMVY4WD7SY5WX${String(seq).padStart(3, "0")}`,
  );

export const daemonDouble = Effect.gen(function* () {
  const held = yield* SubscriptionRef.make<ReadonlyArray<Entry>>([]);
  const { call, ...sends } = sendDouble();
  const answered: Array<Answered> = [];
  const replies: Array<Reply> = [];
  const unreadable = new Set<string>();
  const daemon = Daemon.of({
    call: ((action: { readonly name: string }, input: never) => {
      if (action.name !== "pico/ask/answer")
        return (call as typeof Daemon.Service.call)(action as never, input);
      answered.push(input as Answered);
      const next = replies.shift() ?? { _tag: "Sent", seq: 1 };
      return "reason" in next && next._tag === "Offline" ? Effect.fail(next) : Effect.succeed(next);
    }) as never,
    subscribe: ((action: { readonly name: string }) =>
      action.name === "pico/loop/states"
        ? Stream.concat(Stream.make([]), Stream.never)
        : Stream.die("the card follows only pico/loop/states")) as never,
  });
  const entries = Entries.of({
    of: (id) =>
      SubscriptionRef.changes(held).pipe(
        Stream.mapEffect((all) =>
          unreadable.has(id)
            ? Effect.fail(new Error("unreadable") as never)
            : Effect.succeed(all.filter((each) => each.session === id)),
        ),
      ),
    latest: () => Stream.die("the card reads no latest entry"),
    load: () => Stream.die("the card loads no entry"),
  });
  return {
    ...sends,
    daemon,
    entries,
    answered,
    // The entries stream of this session fails at its next change.
    breakEntries: (id: SessionId) => Effect.sync(() => void unreadable.add(id)),
    // The next answer the daemon gives, in place of Sent.
    replyNext: (reply: Reply) => Effect.sync(() => void replies.push(reply)),
    commit: (committed: ReadonlyArray<Entry>) =>
      SubscriptionRef.update(held, (now) => [...now, ...committed]),
  };
});

// The window with its composer and card; loaded holds the UI plugins' hook handlers, which a test
// changes to list or drop a panel.
export const open = (
  double: Effect.Success<typeof daemonDouble>,
  drafts = memoryDrafts(),
  warnings: Array<string> = [],
) =>
  Effect.gen(function* () {
    const all = [composerUi, askUi];
    const handlersOf = (plugins: typeof all) =>
      plugins.flatMap(({ api, hooks }) =>
        hooks.map((handler) => ({ ...handler, plugin: api.name })),
      );
    const allHandlers = handlersOf(all);
    const composerHandlers = handlersOf([composerUi]);
    const loaded = yield* SubscriptionRef.make<UiPlugin.Contributions>({
      handlers: allHandlers,
      commands: [],
      sidebars: [],
      tabs: [],
    });
    const services = Layer.mergeAll(
      Query.layer(),
      warningsInto(warnings),
      Layer.succeed(Daemon, double.daemon),
      Layer.succeed(Entries, double.entries),
      drafts,
      memoryCopies(),
      memoryTabs(),
      Layout.toLayer(() => Effect.void),
      Layer.succeed(UiPlugin.Loaded, {
        changes: SubscriptionRef.changes(loaded),
        openers: Stream.never,
      }),
    );
    const context = yield* Layer.build(
      Layer.merge(
        composerUi.features.pipe(Layer.provide(services)),
        askUi.features.pipe(Layer.provide(services)),
      ),
    );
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
      // Takes the asks' panel out of the composer's list, or lists it again.
      unlist: SubscriptionRef.set(loaded, {
        handlers: [...composerHandlers],
        commands: [],
        sidebars: [],
        tabs: [],
      }),
      list: SubscriptionRef.set(loaded, {
        handlers: [...allHandlers],
        commands: [],
        sidebars: [],
        tabs: [],
      }),
    };
  });

export const show = (double: Effect.Success<typeof daemonDouble>, drafts = memoryDrafts()) =>
  Effect.map(open(double, drafts), ({ element }) => element);

const click = (target: DomElement | null) => {
  if (target === null) throw new Error("nothing to click");
  (target as unknown as { click: () => void }).click();
};

export const buttonNamed = (element: DomElement, name: string) =>
  [...element.querySelectorAll("button")].find(
    (button) => (button.getAttribute("aria-label") ?? button.textContent) === name,
  ) ?? null;

export const press = (element: DomElement, name: string) =>
  click(buttonNamed(element, name) as never);

export const pick = (element: DomElement, label: string) =>
  click(element.querySelector(`input[type="radio"][value="${label}"]`));

export const typeAnswer = (element: DomElement, text: string) => {
  const field = element.querySelector(
    'input[aria-label="Your own answer"]',
  ) as unknown as HTMLInputElement | null;
  if (field === null) throw new Error("no answer field");
  field.value = text;
  field.dispatchEvent(new dom.Event("input", { bubbles: true }));
};

export const submit = (element: DomElement) =>
  element
    .querySelector("form[data-ask-card]")
    ?.dispatchEvent(new dom.Event("submit", { bubbles: true, cancelable: true }));

export const questionText = (element: DomElement) =>
  element.querySelector("h2[tabindex]")?.textContent ?? null;
export const messageField = (element: DomElement) => element.querySelector("[data-message-field]");
export const typeMessage = (element: DomElement, text: string) => {
  const field = messageField(element);
  if (field === null) throw new Error("no message field");
  typeInto(field, text);
};
export const messageText = (element: DomElement) => fieldText(messageField(element));
export const cardOf = (element: DomElement) => element.querySelector("[data-ask-card]");
export { settled } from "@usepico/composer-ui/testing";
