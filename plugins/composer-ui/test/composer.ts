// Shows pico/composer-ui's Composer in happy-dom elements, over a Daemon double that records its
// pico/loop/send and pico/images/add calls and a double of the window's Entries, which the test
// fills, and gives it files the way the browser does.
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import { Composer, ComposerEvent, WorkspaceAnswer } from "@usepico/composer-ui/api";
import {
  composerUi,
  fieldText,
  messageField,
  type SendInput,
  sendDouble,
  settled,
} from "@usepico/composer-ui/testing";
import { ModelPicker } from "@usepico/models-ui/api";
import { Entry, SessionId } from "@usepico/transcript/api";
import {
  Daemon,
  type Drafts,
  Entries,
  type EntriesFailed,
  Layout,
  UiPlugin,
} from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, memoryTabs } from "@usepico/ui/testing";
import type { Element as DomElement, Window } from "happy-dom";

// asked counts the times the composer asked for a workspace and ask is the id of the latest ask; both are on
// the element as data-asked and data-ask.
const Root = Html.component({
  name: "Root",
  props: Schema.Struct({
    session: Schema.NullOr(SessionId),
    answer: Schema.optionalKey(WorkspaceAnswer),
  }),
  model: Schema.Struct({ asked: Schema.Int, ask: Schema.Int }),
  message: ComposerEvent,
}).make({
  init: () => ({ asked: 0, ask: 0 }),
  update: ($, { ask }) => $.evolve({ asked: $.model.asked + 1, ask }),
  view: (h, { asked, ask }) =>
    h.div
      .attr("data-asked", String(asked))
      .attr("data-ask", String(ask))
      .children(
        h.props.session !== null &&
          Composer.render(h, {
            key: "composer",
            props: {
              session: h.props.session,
              ...(h.props.answer === undefined ? {} : { answer: h.props.answer }),
            },
            onEmit: { NeedsWorkspace: ({ ask }) => ComposerEvent.NeedsWorkspace({ ask }) },
            fallback: () => h.p("Loading the Feature"),
          }),
      ),
});

export const daemonDouble = Effect.gen(function* () {
  const lists = new Map<SessionId, SubscriptionRef.SubscriptionRef<ReadonlyArray<Entry>>>();
  const moved = new Map<SessionId, SessionId>();
  const listOf = Effect.fnUntraced(function* (session: SessionId) {
    const id = moved.get(session) ?? session;
    const known = lists.get(id);
    if (known !== undefined) return known;
    const made = yield* SubscriptionRef.make<ReadonlyArray<Entry>>([]);
    lists.set(id, made);
    return made;
  });
  const paused = yield* SubscriptionRef.make<ReadonlySet<SessionId>>(new Set());
  const ended = yield* Deferred.make<never, EntriesFailed>();
  const reads = { opened: 0, open: 0 };
  let recordings = 0;
  const { call, ...sends } = sendDouble();
  const record = ({ session, id, text }: Omit<SendInput, "images">, kind = "input") =>
    Effect.andThen(listOf(SessionId.make(session)), (held) =>
      SubscriptionRef.update(held, (entries) => [
        ...entries,
        Schema.decodeSync(Entry)({
          seq: entries.length + 1,
          session,
          at: 0,
          kind,
          key: id,
          data: { from: "pico/server", text },
        }),
      ]),
    );
  return {
    ...sends,
    daemon: Daemon.of({
      call: ((action: { readonly name: string }, input: SendInput) =>
        Effect.andThen(
          action.name === "pico/loop/send" && recordings-- > 0 ? record(input) : Effect.void,
          (call as typeof Daemon.Service.call)(action as never, input as never),
        )) as never,
      subscribe: ((action: { readonly name: string }) =>
        action.name === "pico/loop/states"
          ? SubscriptionRef.changes(paused).pipe(
              Stream.map((held) => [...held].map((session) => ({ session, paused: true }))),
            )
          : Stream.die("composer-ui follows only pico/loop/states")) as never,
    }),
    entries: Entries.of({
      of: (session) =>
        Stream.unwrap(
          Effect.acquireRelease(
            Effect.map(listOf(session), (held) => {
              reads.opened += 1;
              reads.open += 1;
              return SubscriptionRef.changes(held).pipe(
                Stream.interruptWhen(Deferred.await(ended)),
              );
            }),
            () => Effect.sync(() => void (reads.open -= 1)),
          ),
        ),
      latest: () => Stream.die("composer-ui reads no latest entry"),
      load: () => Stream.die("composer-ui loads no entry"),
    }),
    // How often the session's entries were read, and how many of those reads still go on.
    reads,
    // Adds the message to the session's entries, as an input unless kind says otherwise.
    record,
    // Makes the entries of the session read as the entries of the other one, as the real Entries
    // follows a draft that became a session through its head.
    move: (from: SessionId, to: SessionId) => Effect.sync(() => void moved.set(from, to)),
    // Records the next message sent before its answer, whatever that is.
    recordNext: Effect.sync(() => void (recordings = 1)),
    // Makes pico/loop/states say that the session is paused, or not.
    pause: (session: SessionId, value: boolean) =>
      SubscriptionRef.update(paused, (held) => {
        const next = new Set(held);
        if (value) next.add(session);
        else next.delete(session);
        return next;
      }),
    // Ends the session's entries.
    end: (why: EntriesFailed) => Deferred.fail(ended, why),
  };
});

// A plugin's own ModelPicker, which shows the session it is given and reports a problem and then null
// on its buttons.
export const ownPicker = ModelPicker.toLayer(
  Html.component({
    name: "OwnPicker",
    props: ModelPicker.props,
    model: Schema.Struct({}),
    message: ModelPicker.events,
    events: ModelPicker.events,
  }).make({
    init: () => ({}),
    update: { Reported: ($, { problem }) => $.emit(ModelPicker.events.Reported({ problem })) },
    view: (h) =>
      h.div.attr("aria-label", "Own picker").children(
        h.p.children(h.props.session),
        ...["acme is down", null].map((problem) =>
          h.button
            .attrs({ type: "button", "aria-label": `Report ${problem}` })
            .on("click", ModelPicker.events.Reported({ problem }))
            .children("Report"),
        ),
      ),
  }),
);

// The test environment's happy-dom window, which the root tsconfig's types leave out.
const dom = globalThis as unknown as Window;

// One window's pico/composer-ui, whose layer outlives the composers it shows. unload closes that layer,
// as the window does when the plugin leaves it.
export const openWindow = (
  double: Effect.Success<typeof daemonDouble>,
  picker: Layer.Layer<ModelPicker> | Layer.Layer<never> = Layer.empty,
  drafts: Layer.Layer<Drafts> = memoryDrafts(),
  others: ReadonlyArray<UiPlugin.Defined> = [],
) =>
  Effect.gen(function* () {
    const opened: Array<Parameters<typeof Layout.make>[0]> = [];
    const handlersOf = (plugins: ReadonlyArray<UiPlugin.Defined>) =>
      plugins.flatMap(({ api, hooks }) =>
        hooks.map((handler) => ({ ...handler, plugin: api.name })),
      );
    const loaded = yield* SubscriptionRef.make<UiPlugin.Contributions>({
      handlers: handlersOf(others),
      commands: [],
      sidebars: [],
      tabs: [],
    });
    const services = Layer.mergeAll(
      Layer.succeed(Daemon, double.daemon),
      Layer.succeed(Entries, double.entries),
      drafts,
      memoryCopies(),
      memoryTabs(),
      Layout.toLayer((args) => Effect.sync(() => void opened.push(args))),
      Layer.succeed(UiPlugin.Loaded, {
        changes: SubscriptionRef.changes(loaded),
        openers: Stream.never,
      }),
    );
    const plugin = yield* Scope.fork(yield* Effect.scope);
    const context = yield* Layer.buildWithScope(
      Layer.mergeAll(
        composerUi.features.pipe(Layer.provide(services)) as Layer.Layer<Composer>,
        picker,
        ...others.map((other) => other.features.pipe(Layer.provide(services))),
      ),
      plugin,
    );
    let roots = 0;
    return {
      // Gives the window the handlers of these plugins in place of those it had, as a plugin's Stream of hooks does.
      reload: (next: ReadonlyArray<UiPlugin.Defined>) =>
        SubscriptionRef.update(loaded, (before) => ({ ...before, handlers: handlersOf(next) })),
      opened,
      show: (session: SessionId) =>
        Effect.gen(function* () {
          const element = dom.document.createElement("div");
          dom.document.body.append(element);
          yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
          const root = yield* BrowserHost.mountEffect(Root, { session }, element as never, {
            head: false,
            key: `root-${++roots}`,
          }).pipe(Effect.provideContext(context));
          yield* settled(() => messageField(element) !== null);
          const field = messageField(element);
          if (field === null) throw new Error("no message field");
          return {
            element,
            field,
            close: () => root.setProps({ session: null }),
            switchTo: (session: SessionId) => root.setProps({ session }),
            // How often the composer asked, the id of its latest ask, and what the page answers to an ask.
            asked: () => Number(element.firstElementChild?.getAttribute("data-asked")),
            ask: () => Number(element.firstElementChild?.getAttribute("data-ask")),
            answer: (answer: typeof WorkspaceAnswer.Type | null) =>
              root.setProps(answer === null ? { session } : { session, answer }),
          };
        }),
      unload: Scope.close(plugin, Exit.void),
    };
  });

export const show = (
  double: Effect.Success<typeof daemonDouble>,
  session: SessionId,
  picker?: Layer.Layer<ModelPicker>,
  others?: ReadonlyArray<UiPlugin.Defined>,
) =>
  Effect.gen(function* () {
    const { show, unload, opened } = yield* openWindow(double, picker, undefined, others);
    return { ...(yield* show(session)), unload, opened };
  });

// The name of the file behind each object URL the page made and did not revoke yet.
export const objectUrls = Effect.acquireRelease(
  Effect.sync(() => {
    const live = new Map<string, string>();
    let made = 0;
    const own = globalThis.URL;
    globalThis.URL = class extends own {
      static override createObjectURL(blob: Blob) {
        const url = `blob:test/${++made}` as const;
        live.set(url, (blob as File).name);
        return url;
      }
      static override revokeObjectURL(url: string) {
        live.delete(url);
      }
    };
    return { live, own };
  }),
  ({ own }) =>
    Effect.sync(() => {
      globalThis.URL = own;
    }),
).pipe(Effect.map(({ live }) => live));

// A file whose bytes are its name.
export const fileOf = (name: string, type = "image/png") => new File([name], name, { type });

export const pick = (element: DomElement, files: ReadonlyArray<File>) => {
  const input = element.querySelector('input[type="file"]');
  if (input === null) throw new Error("the composer has no file input");
  Object.defineProperty(input, "files", { value: files, configurable: true });
  input.dispatchEvent(new dom.Event("change", { bubbles: true }));
};

// Pastes into the message field, and answers the text the field shows then.
export const paste = (element: DomElement, files: ReadonlyArray<File>, text = "") => {
  const event = new dom.Event("paste", { bubbles: true, cancelable: true });
  Object.assign(event, { clipboardData: { files, getData: () => text } });
  const field = messageField(element);
  field?.dispatchEvent(event);
  return fieldText(field);
};

const imagesIn = (parent: DomElement | null) =>
  [...(parent?.querySelectorAll("img") ?? [])].map((image) => image.getAttribute("alt"));

export const attached = (element: DomElement) =>
  imagesIn(element.querySelector('[aria-label="Attached images"]'));

export const refusals = (element: DomElement) =>
  [...element.querySelectorAll('[role="alert"] p')].map(({ textContent }) => textContent);

// Each unsent message as its lines of text and the names of its images.
export const unsent = (element: DomElement) =>
  [...element.querySelectorAll('[aria-label="Unsent message"]')].map((each) => ({
    lines: [...each.querySelectorAll("p")].map(({ textContent }) => textContent),
    images: imagesIn(each),
  }));
