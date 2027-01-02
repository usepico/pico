// Shows pico/models-ui's ModelPicker in a happy-dom element, in a form beside a message field as the
// composer has it, over doubles of Entries, whose newest model entry a test sets for each session,
// and of Daemon, whose pico/models/list and pico/loop/set-model calls it records and answers.
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import * as Query from "effect/ui/Query";
import * as QueryPersistence from "effect/ui/QueryPersistence";
import * as UiSchema from "effect/ui/UiSchema";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import type { ModelRef, ModelsApi } from "@usepico/models/api";
import { ModelPicker } from "@usepico/models-ui/api";
import { modelsUi } from "@usepico/models-ui/testing";
import { Entry, SessionId } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed, Drafts, Entries, Layout, UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, memoryTabs, withLines } from "@usepico/ui/testing";
import type {
  Element as DomElement,
  HTMLElement as DomHtmlElement,
  HTMLInputElement,
  Window,
} from "happy-dom";

type ModelList = (typeof ModelsApi.actions.list)["output"]["Type"];
type SetModel = { readonly session: string; readonly model: ModelRef };

export const s1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1");
export const s2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T2");

export const listed = (
  provider: string,
  model: string,
  name: string,
  ...efforts: ReadonlyArray<string>
) => ({ provider, model, name, contextWindow: null, efforts });

const RootMessage = UiSchema.TaggedEnum({
  Reported: { problem: Schema.NullOr(Schema.String) },
  Submitted: {},
});

const Root = Html.component({
  name: "Root",
  props: Schema.Struct({ session: Schema.NullOr(SessionId) }),
  model: Schema.Struct({ problem: Schema.NullOr(Schema.String), submitted: Schema.Int }),
  message: RootMessage,
}).make({
  init: () => ({ problem: null, submitted: 0 }),
  update: {
    Reported: ($, { problem }) => $.evolve({ problem }),
    Submitted: ($) => $.evolve({ submitted: (count) => count + 1 }),
  },
  view: (h, { problem, submitted }) =>
    h.div.children(
      problem !== null && h.p.attr("role", "alert").children(problem),
      h.form
        .attr("data-submitted", `${submitted}`)
        .on("submit", RootMessage.Submitted())
        .children(
          h.textarea.attr("aria-label", "Message"),
          h.props.session !== null &&
            ModelPicker.render(h, {
              key: h.props.session,
              props: { session: h.props.session },
              onEmit: ({ problem }) => RootMessage.Reported({ problem }),
              fallback: () => h.p("Loading the Feature"),
            }),
          h.button.attr("type", "submit").children("Send"),
        ),
    ),
});

let seq = 0;
const modelEntry = (session: SessionId, model: ModelRef) =>
  Schema.decodeSync(Entry)({
    seq: ++seq,
    session,
    at: 0,
    kind: "model",
    key: null,
    data: { model },
  });

const offline: DaemonFailed = { _tag: "Offline", reason: "not connected to pico/server yet" };

export const picoDouble = Effect.gen(function* () {
  const online = yield* SubscriptionRef.make(true);
  const newest = new Map<string, SubscriptionRef.SubscriptionRef<Entry | null>>();
  for (const session of [s1, s2])
    newest.set(session, yield* SubscriptionRef.make<Entry | null>(null));
  const entryOf = (session: string) => {
    const entry = newest.get(session);
    return entry === undefined ? Effect.die(`no session ${session}`) : Effect.succeed(entry);
  };
  let models: ModelList | DaemonFailed = [];
  const refusals: Array<string> = [];
  const lists: Array<unknown> = [];
  const asked: Array<SetModel> = [];
  const listing = yield* Latch.make(true);
  const switching = yield* Latch.make(true);
  const switchOf = (session: SessionId, model: ModelRef) =>
    Effect.flatMap(entryOf(session), (entry) =>
      SubscriptionRef.set(entry, modelEntry(session, model)),
    );
  const list = (input: unknown) =>
    Effect.gen(function* () {
      lists.push(input);
      yield* listing.await;
      return yield* "_tag" in models ? Effect.fail(models) : Effect.succeed(models);
    });
  const setModel = (input: SetModel) =>
    Effect.gen(function* () {
      asked.push(input);
      yield* switching.await;
      const refusal = refusals.shift();
      if (refusal === "NoSession") return { _tag: "NoSession" };
      if (refusal !== undefined) return yield* Effect.fail({ _tag: "Failed", message: refusal });
      yield* switchOf(SessionId.make(input.session), input.model);
      return { _tag: "Set", seq };
    });
  const answers: Record<string, (input: never) => Effect.Effect<unknown, unknown>> = {
    "pico/models/list": list,
    "pico/loop/set-model": setModel,
  };
  const drafts = yield* Layer.build(memoryDrafts());
  return {
    drafts: Context.get(drafts, Drafts),
    daemon: Daemon.of({
      call: ((action: { readonly name: string }, input: never) =>
        Effect.flatMap(SubscriptionRef.get(online), (connected) =>
          connected
            ? (answers[action.name]?.(input) ?? Effect.die(`the double answers no ${action.name}`))
            : Effect.fail(offline),
        )) as never,
      subscribe: () => Stream.die("models-ui follows no action"),
    }),
    entries: Entries.of({
      of: () => Stream.die("models-ui reads no whole session"),
      latest: (session, kind) =>
        kind === "model"
          ? Stream.unwrap(Effect.map(entryOf(session), SubscriptionRef.changes))
          : Stream.succeed(null),
      load: () => Stream.die("models-ui loads no content"),
    }),
    // What the device holds, which outlives a window.
    device: Context.get(yield* Layer.build(KeyValueStore.layerMemory), KeyValueStore.KeyValueStore),
    lists,
    asked,
    listModels: (answer: ModelList | DaemonFailed) => Effect.sync(() => void (models = answer)),
    // pico/models/list and pico/loop/set-model answer once their latch is open.
    listing,
    switching,
    switchOf,
    refuseNext: (why: string) => Effect.sync(() => void refusals.push(why)),
    disconnect: SubscriptionRef.set(online, false),
    reconnect: SubscriptionRef.set(online, true),
  };
});

// The test environment's happy-dom window, which the root tsconfig's types leave out.
const dom = globalThis as unknown as Window;

// Lets the window's fibers run until check holds, or a thousand times, with the clock still.
const settled = (check: () => boolean) =>
  Effect.andThen(Effect.yieldNow, TestClock.adjust(0)).pipe(
    Effect.repeat({ until: check, times: 1_000 }),
  );

export const idle = settled(() => false).pipe(Effect.asVoid);

const textOf = (element: DomElement | null) => element?.textContent ?? null;

// A window around what mount puts in the element: the layers every Feature of pico/models-ui needs, the
// element in the document, and the helpers that read and drive the menu a trigger opens.
export const frame = <Features, Props>(
  pico: Effect.Success<typeof picoDouble>,
  features: Layer.Layer<Features, never, never>,
  mount: (
    element: DomElement,
    context: Context.Context<Features>,
  ) => Effect.Effect<{ readonly setProps: (props: Props) => void }, never, Scope.Scope>,
) =>
  Effect.gen(function* () {
    const services = Layer.mergeAll(
      Query.layer().pipe(
        Layer.provide(
          QueryPersistence.layerKvs({ prefix: "pico/models-ui", maxAge: Duration.infinity }).pipe(
            Layer.provide(Layer.succeed(KeyValueStore.KeyValueStore, pico.device)),
          ),
        ),
      ),
      Layer.succeed(Daemon, pico.daemon),
      Layer.succeed(Entries, pico.entries),
      Layer.succeed(Drafts, pico.drafts),
      memoryCopies(),
      memoryTabs(),
      Layout.toLayer(() => Effect.void),
      Layer.succeed(UiPlugin.Loaded, { changes: Stream.never, openers: Stream.never }),
    ).pipe(withLines);
    const context = yield* Layer.build(features.pipe(Layer.provide(services)));
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    const root = yield* mount(element, context);
    const find = (selector: string) => {
      const found = element.querySelector<DomHtmlElement>(selector);
      if (found === null) throw new Error(`nothing matches ${selector}`);
      return found;
    };
    const chip = () => element.querySelector('[aria-haspopup="dialog"]');
    const popup = () => element.querySelector('[role="dialog"]');
    const row = (name: string) => {
      const found = [...element.querySelectorAll<DomHtmlElement>('[role="option"]')].find((each) =>
        each.getAttribute("aria-label")?.startsWith(name),
      );
      if (found === undefined) throw new Error(`no row is named ${name}`);
      return found;
    };
    yield* idle;
    return {
      root,
      element,
      find,
      row,
      // The trigger's visible text: the model's name, then its effort after a dot.
      chip: () =>
        [...(chip()?.querySelector("span")?.childNodes ?? [])]
          .map((node) => node.textContent)
          .join(" · ") || null,
      isOpen: () => popup() !== null,
      // Each line of the list, the active row marked with > and the session's model with *.
      lines: () =>
        [...element.querySelectorAll('[role="listbox"] p, [role="option"]')].map((line) =>
          line.getAttribute("role") === "option"
            ? `${line.id === find("[role=combobox]").getAttribute("aria-activedescendant") ? ">" : " "}${line.getAttribute("aria-selected") === "true" ? "*" : " "} ${line.getAttribute("aria-label")}`
            : textOf(line),
        ),
      hint: () => textOf(element.querySelector('[role="status"]')),
      click: (target: DomHtmlElement) =>
        Effect.andThen(
          Effect.sync(() => target.click()),
          idle,
        ),
      open: Effect.andThen(
        Effect.sync(() => find('[aria-haspopup="dialog"]').click()),
        idle,
      ),
      point: (target: DomHtmlElement) =>
        Effect.andThen(
          Effect.sync(() =>
            target.dispatchEvent(new dom.PointerEvent("pointermove", { bubbles: true })),
          ),
          idle,
        ),
      pressOn: (target: DomHtmlElement) =>
        Effect.andThen(
          Effect.sync(() =>
            target.dispatchEvent(
              new dom.PointerEvent("pointerdown", {
                bubbles: true,
                composed: true,
                isPrimary: true,
                pointerType: "mouse",
              }),
            ),
          ),
          idle,
        ),
      type: (text: string) =>
        Effect.andThen(
          Effect.sync(() => {
            const search = find("[role=combobox]") as HTMLInputElement;
            search.value = text;
            search.dispatchEvent(new dom.Event("input", { bubbles: true }));
          }),
          idle,
        ),
      // Presses the key where the focus is, and answers whether the page kept it from the browser.
      press: (
        key: string,
        details: {
          readonly shiftKey?: boolean;
          readonly altKey?: boolean;
          readonly metaKey?: boolean;
          readonly ctrlKey?: boolean;
          readonly isComposing?: boolean;
        } = {},
      ) =>
        Effect.gen(function* () {
          const event = new dom.KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
            ...details,
          });
          dom.document.activeElement?.dispatchEvent(event);
          yield* idle;
          return event.defaultPrevented;
        }),
      focused: () => {
        const { activeElement } = dom.document;
        return activeElement?.getAttribute("aria-label") ?? activeElement?.tagName;
      },
    };
  });

// A window that shows the session's picker, until the scope closes.
export const show = (pico: Effect.Success<typeof picoDouble>, session = s1) =>
  Effect.gen(function* () {
    const window = yield* frame(
      pico,
      modelsUi.features as Layer.Layer<ModelPicker, never, never>,
      (element, context) =>
        BrowserHost.mountEffect(Root, { session }, element as never, { head: false }).pipe(
          Effect.provideContext(context),
        ),
    );
    return {
      ...window,
      problem: () => textOf(window.element.querySelector('[role="alert"]')),
      // Closes the picker's panel and opens the one of the given session, if any.
      goTo: (next: SessionId | null) =>
        Effect.andThen(
          Effect.sync(() => window.root.setProps({ session: next })),
          idle,
        ),
      submitted: () => window.find("form").getAttribute("data-submitted"),
    };
  });
