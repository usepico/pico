// Shows pico/composer-ui's Composer in a happy-dom element, over a Daemon double that records its
// pico/loop/send and pico/images/add calls, and gives it files the way the browser does.
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import { Composer } from "@usepico/composer-ui/api";
import { composerUi, messageField, sendDouble } from "@usepico/composer-ui/testing";
import { SessionId } from "@usepico/transcript/api";
import { Daemon, Layout, UiPlugin } from "@usepico/ui/client";
import type { Element as DomElement, Window } from "happy-dom";

const Root = Html.component({
  name: "Root",
  props: Schema.Struct({ session: Schema.NullOr(SessionId) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.div.children(
      h.props.session !== null &&
        Composer.render(h, {
          key: "composer",
          props: { session: h.props.session },
          fallback: () => h.p("Loading the Feature"),
        }),
    ),
});

export const daemonDouble = Effect.sync(() => {
  const { call, ...sends } = sendDouble();
  return {
    ...sends,
    daemon: Daemon.of({ call, subscribe: () => Stream.die("composer-ui follows no action") }),
  };
});

// The test environment's happy-dom window, which the root tsconfig's types leave out.
const dom = globalThis as unknown as Window;

export const show = (double: Effect.Success<typeof daemonDouble>, session: SessionId) =>
  Effect.gen(function* () {
    const services = Layer.mergeAll(
      Layer.succeed(Daemon, double.daemon),
      Layout.toLayer(() => Effect.void),
      Layer.succeed(UiPlugin.Loaded, { changes: Stream.never }),
    );
    const context = yield* Layer.build(
      composerUi.features.pipe(Layer.provide(services)) as Layer.Layer<Composer>,
    );
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    const root = yield* BrowserHost.mountEffect(Root, { session }, element as never, {
      head: false,
    }).pipe(Effect.provideContext(context));
    return { element, close: () => root.setProps({ session: null }) };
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

// Pastes into the message field, and answers whether the page cancelled the browser's own paste,
// which would insert the text.
export const paste = (element: DomElement, files: ReadonlyArray<File>, text = "") => {
  const event = new dom.Event("paste", { bubbles: true, cancelable: true });
  Object.assign(event, { clipboardData: { files, getData: () => text } });
  messageField(element)?.dispatchEvent(event);
  return event.defaultPrevented;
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
