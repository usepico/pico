// Shows pico/files-ui's FilePage in a happy-dom element over a Daemon double that holds a small disk: the state
// and the entries of each path a test sets, which the double streams and changes, and the bytes of each file,
// which its read calls answer, at once or when the test lets them.
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import * as Schema from "effect/Schema";
import {
  FilePage,
  FilePicture,
  FileView,
  FileViewer,
  FilesUi,
  type FileState,
  type Line,
  type Listing,
} from "@usepico/files-ui/api";
import { filesUi } from "@usepico/files-ui/testing";
import {
  Arrivals,
  Copies,
  Daemon,
  type DaemonFailed,
  Layout,
  OpenFile,
  TabPlace,
  UiPlugin,
} from "@usepico/ui/client";
import {
  type Kept,
  memoryCopies,
  memoryCopiesOver,
  memoryDrafts,
  memoryTabs,
  noEntries,
} from "@usepico/ui/testing";
import type { Element as DomElementType, HTMLElement as HTMLElementType, Window } from "happy-dom";

export const dom = globalThis as unknown as Window;

let roots = 0;

const Root = Html.component({
  name: "Root",
  props: Schema.Struct({ ...FilePage.props.fields, also: Schema.optionalKey(Schema.String) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const { also, ...page } = h.props;
    return h.div.children(
      FilePage.render(h, {
        key: "page",
        props: page,
        fallback: () => h.p("Loading the Feature"),
      }),
      also !== undefined &&
        FilePage.render(h, {
          key: "also",
          props: { path: also },
          fallback: () => h.p("Loading the Feature"),
        }),
    );
  },
});

export interface Held {
  readonly input: {
    readonly path: string;
    readonly offset?: number;
    readonly length: number;
    readonly known?: Known;
  };
  readonly answer: (bytes: Uint8Array | DaemonFailed) => Effect.Effect<void>;
}

export const found = (
  path: string,
  size: number,
  mtime = 1,
  version = `${size}:${mtime}`,
): FileState => ({
  _tag: "Found",
  file: { kind: "file", path, size, mtime, version, content: "text" },
});

export const folder = (path: string): FileState => ({
  _tag: "Found",
  file: { kind: "directory", path },
});

export const entry = (name: string, size = 0, kind: "file" | "directory" = "file", mtime = 1) => ({
  name,
  kind,
  size,
  mtime,
});

export const sha256Of = (data: Uint8Array) =>
  new Bun.CryptoHasher("sha256").update(data).digest("hex");

interface CountInput {
  readonly path: string;
  readonly before: number;
  readonly part: Known;
  readonly since?: Known & { readonly offset: number };
}

interface Known {
  readonly hash: string;
  readonly length: number;
}

// What pico/files-ui/read answers for a read of the part `whole`, which starts at offset in the file:
// nothing but the hash when known names the whole part, the bytes after known when known names the start of it, else all of it.
const answerOf = (whole: Uint8Array, offset: number, known: Known | undefined) => {
  const hash = sha256Of(whole);
  if (
    known === undefined ||
    known.length > whole.length ||
    sha256Of(whole.slice(0, known.length)) !== known.hash
  )
    return { hash, from: offset, data: whole };
  return known.length === whole.length
    ? { hash }
    : { hash, from: offset + known.length, data: whole.slice(known.length) };
};

// A disk over the copies of one device, which a test keeps to start another window on the same device.
export const diskOver = (kept: Map<string, Map<string, Kept>>) =>
  Effect.sync(() => {
    const states = new Map<string, SubscriptionRef.SubscriptionRef<FileState | null>>();
    const listings = new Map<string, SubscriptionRef.SubscriptionRef<Listing | null>>();
    const bytes = new Map<string, Uint8Array>();
    const reads: Array<Held["input"] & { readonly known?: Known }> = [];
    const held: Array<Held> = [];
    const open = { watching: 0, listing: 0 };
    let holding = false;
    let away = false;
    let attempts = 0;
    let probes = 0;
    const refOf = <A>(all: Map<string, SubscriptionRef.SubscriptionRef<A | null>>, path: string) =>
      Effect.gen(function* () {
        const known = all.get(path);
        if (known !== undefined) return known;
        const made = yield* SubscriptionRef.make<A | null>(null);
        all.set(path, made);
        return made;
      });
    const following = <A>(
      all: Map<string, SubscriptionRef.SubscriptionRef<A | null>>,
      path: string,
      counter: "watching" | "listing",
    ) =>
      Stream.unwrap(
        Effect.map(refOf(all, path), (ref) =>
          SubscriptionRef.changes(ref).pipe(
            Stream.filter((value): value is A => value !== null),
            Stream.tap(() => Effect.void),
            Stream.onStart(Effect.sync(() => void (open[counter] += 1))),
            Stream.ensuring(Effect.sync(() => void (open[counter] -= 1))),
          ),
        ),
      );
    const counts: Array<CountInput> = [];
    // What pico/files-ui/count answers over the bytes of the file, when it is not away.
    const counted = (input: CountInput) =>
      Effect.gen(function* () {
        if (away) return yield* Effect.fail({ _tag: "Offline", reason: "not connected" } as const);
        counts.push(input);
        const data = bytes.get(input.path) ?? new Uint8Array();
        const there = data.slice(input.before, input.before + input.part.length);
        if (there.length !== input.part.length || sha256Of(there) !== input.part.hash)
          return { changed: true };
        const since = input.since;
        const from =
          since !== undefined &&
          since.offset <= input.before &&
          sha256Of(data.slice(since.offset, since.offset + since.length)) === since.hash
            ? since.offset
            : 0;
        return {
          from,
          breaks: data.slice(from, input.before).filter((byte) => byte === 10).length,
        };
      });
    const daemon = Daemon.of({
      call: ((
        action: { readonly name: string },
        input: Held["input"] & { readonly known?: Known },
      ) =>
        Effect.gen(function* () {
          if (action.name.endsWith("/count")) return yield* counted(input as never);
          // The probe that tells whether pico is there: it fails at once, as a relative path does.
          if (input.path === "") {
            probes += 1;
            return yield* Effect.fail(
              away
                ? ({ _tag: "Offline", reason: "not connected" } as const)
                : ({ _tag: "Failed", message: "path must be absolute", invalid: true } as const),
            );
          }
          attempts += 1;
          if (away)
            return yield* Effect.fail({ _tag: "Offline", reason: "not connected" } as const);
          reads.push(input);
          if (!holding) {
            const data = bytes.get(input.path) ?? new Uint8Array();
            return answerOf(
              data.slice(input.offset ?? 0, (input.offset ?? 0) + input.length),
              input.offset ?? 0,
              input.known,
            );
          }
          const gate = yield* Deferred.make<Uint8Array | DaemonFailed>();
          held.push({
            input,
            answer: (answer) => Deferred.succeed(gate, answer).pipe(Effect.asVoid),
          });
          const answer = yield* Deferred.await(gate);
          return answer instanceof Uint8Array
            ? answerOf(answer, input.offset ?? 0, input.known)
            : yield* Effect.fail(answer);
        })) as never,
      subscribe: ((action: { readonly name: string }, { path }: { readonly path: string }) =>
        action.name.endsWith("/watch")
          ? following(states, path, "watching")
          : following(listings, path, "listing")) as never,
    });
    return {
      daemon,
      kept,
      reads,
      counts,
      attempts: () => attempts,
      probes: () => probes,
      held,
      open,
      hold: (on: boolean) => {
        holding = on;
      },
      away: (on: boolean) => {
        away = on;
      },
      file: (path: string, text: string | Uint8Array) =>
        Effect.sync(
          () =>
            void bytes.set(path, typeof text === "string" ? new TextEncoder().encode(text) : text),
        ),
      state: (path: string, state: FileState) =>
        Effect.flatMap(refOf(states, path), (ref) => SubscriptionRef.set(ref, state)),
      entries: (path: string, entries: Listing["entries"], truncated = false) =>
        Effect.flatMap(refOf(listings, path), (ref) =>
          SubscriptionRef.set(ref, { entries, truncated }),
        ),
    };
  });

// The copies of a device that keeps nothing of one path, as a page whose copy of it is not there yet.
export const keepsNothingOf = (path: string, held: Map<string, Map<string, Kept>>) => {
  const device = memoryCopiesOver(held);
  return Layer.succeed(
    Copies,
    Copies.of({
      ...device,
      put: (key, part, copy) => (key === path ? Effect.void : device.put(key, part, copy)),
    }),
  );
};

export const disk = Effect.suspend(() => diskOver(new Map()));

export type Disk = Effect.Success<typeof disk>;

// The services of the window over a disk, and the Features of pico/files-ui and the given other UI plugins.
const windowOf = (
  world: Disk,
  others: ReadonlyArray<UiPlugin.Defined> = [],
  copies: Layer.Layer<Copies> = memoryCopies(world.kept),
  opener: OpenFile | null = null,
  arrivals: Stream.Stream<unknown> = Stream.never,
  place: typeof TabPlace.Service | null = null,
) =>
  Effect.gen(function* () {
    const all = [filesUi, ...others];
    const opened: Array<unknown> = [];
    const loaded = yield* SubscriptionRef.make<UiPlugin.Contributions>({
      handlers: all.flatMap(({ api, hooks }) =>
        hooks.map((handler) => ({ ...handler, plugin: api.name })),
      ),
      commands: [],
      sidebars: [],
      tabs: [],
    });
    const services = Layer.mergeAll(
      Layer.succeed(Daemon, world.daemon),
      Layer.succeed(UiPlugin.Loaded, {
        changes: SubscriptionRef.changes(loaded),
        openers: Stream.never,
      }),
      noEntries,
      memoryDrafts(),
      copies,
      memoryTabs(),
      Layout.toLayer((open) => Effect.sync(() => void opened.push(open))),
      Layer.succeed(OpenFile, opener),
      Layer.succeed(Arrivals, arrivals),
      ...(place === null ? [] : [Layer.succeed(TabPlace, place)]),
    );
    const contexts = yield* Effect.forEach(all, (plugin) =>
      Layer.build(plugin.features.pipe(Layer.provide(services))),
    );
    const context = contexts.reduceRight<Context.Context<FilePage>>(
      (merged, each) => Context.merge(merged, each),
      Context.empty() as Context.Context<FilePage>,
    );
    return { context, opened };
  });

// Shows FilePage with pico/files-ui and the given other UI plugins loaded. Answers the element, the tabs the
// page asked Layout to open, and a function that gives the page other props.
export const show = (
  props: { readonly path: string; readonly line?: Line; readonly also?: string },
  world: Disk,
  others: ReadonlyArray<UiPlugin.Defined> = [],
  copies: Layer.Layer<Copies> = memoryCopies(world.kept),
  opener: OpenFile | null = null,
  arrivals: Stream.Stream<unknown> = Stream.never,
  place: typeof TabPlace.Service | null = null,
) =>
  Effect.gen(function* () {
    const { context, opened } = yield* windowOf(world, others, copies, opener, arrivals, place);
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    const root = yield* BrowserHost.mountEffect(Root, props, element as never, {
      head: false,
      key: `root${(roots += 1)}`,
    }).pipe(Effect.provideContext(context));
    return {
      element,
      opened,
      change: (next: { readonly path: string; readonly line?: Line }) =>
        root.setProps(props.also === undefined ? next : { ...next, also: props.also }),
    };
  });

export interface Shown {
  readonly path: string;
  readonly alt: string;
  readonly inLink?: boolean;
}

const Pictures = Html.component({
  name: "Pictures",
  props: Schema.Struct({
    shown: Schema.Array(
      Schema.Struct({ path: Schema.String, alt: Schema.String, inLink: Schema.Boolean }),
    ),
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.p.children(
      h.props.shown.map(({ path, alt, inLink }, at) =>
        FilePicture.render(h, {
          key: String(at),
          props: { path, alt, inLink },
          fallback: () => h.span(`${alt} (no Feature)`),
        }),
      ),
    ),
});

// Shows the FilePicture of each given picture, in a paragraph, with pico/files-ui loaded.
export const showPictures = (
  shown: ReadonlyArray<Shown>,
  world: Disk,
  copies: Layer.Layer<Copies> = memoryCopies(world.kept),
) =>
  Effect.gen(function* () {
    const { context, opened } = yield* windowOf(world, [], copies);
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    const props = (list: ReadonlyArray<Shown>) => ({
      shown: list.map((each) => ({ inLink: false, ...each })),
    });
    const root = yield* BrowserHost.mountEffect(Pictures, props(shown), element as never, {
      head: false,
      key: `root${(roots += 1)}`,
    }).pipe(Effect.provideContext(context as unknown as Context.Context<FilePicture>));
    return { element, opened, change: (next: ReadonlyArray<Shown>) => root.setProps(props(next)) };
  });

export const settled = (check: () => boolean) =>
  Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")).pipe(
    Effect.repeat({ until: check, times: 1_000 }),
    Effect.flatMap(() =>
      check() ? Effect.void : Effect.die(new Error("the page did not settle")),
    ),
  );

// Lets the window's fibers run for a while with nothing to wait for.
export const quiet = Effect.forEach(Array.from({ length: 50 }), () =>
  Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")),
);

const keyOf = (type: string) => type.slice(type.lastIndexOf("/") + 1);

// A UI plugin as another author writes it against the public API only: each key is a viewer of the type
// <plugin>/<key>, offered for the files when holds, which a one-line view of FileViewer.text draws.
export const viewers = (
  plugin: string,
  keys: ReadonlyArray<{ readonly key: string; readonly order?: number; readonly lines?: boolean }>,
  holds: (file: import("@usepico/files-ui/api").FileDescription) => boolean = () => true,
) => {
  const types = keys.map(({ key }) => `${plugin}/${key}`);
  const api = UiPlugin.api(plugin, { features: types.map((type) => FileView(type)) as never });
  return UiPlugin.define(api, {
    features: types
      .map((type) =>
        FileView(type).toLayer(
          FileViewer.text((h, { text, line }) =>
            h.p(`${keyOf(type)}: ${text}${line ? ` [line ${line.from}-${line.to}]` : ""}`),
          ),
        ),
      )
      .reduce((merged, each) => Layer.merge(merged, each)) as never,
    hooks: keys.map(({ key, order, lines }) =>
      FilesUi.offer(`${plugin}/${key}`, holds, {
        ...(order === undefined ? {} : { order }),
        ...(lines === undefined ? {} : { lines }),
      }),
    ),
  });
};

export const labels = (element: DomElementType) =>
  [...element.querySelectorAll('[role="radio"]')].map((each) => each.textContent);

export const checked = (element: DomElementType) =>
  element.querySelector('[role="radio"][aria-checked="true"]')?.textContent;

export const press = (element: DomElementType | null, key: string) =>
  element?.dispatchEvent(new dom.KeyboardEvent("keydown", { key, bubbles: true }));

export const click = (element: DomElementType | null | undefined) =>
  (element as HTMLElementType | null | undefined)?.click();

export const nth = <A>(items: ReadonlyArray<A>, at: number): A => {
  const item = items[at];
  if (item === undefined) throw new Error(`there is no item ${at}`);
  return item;
};

export const modClick = (element: DomElementType) =>
  element.dispatchEvent(new dom.MouseEvent("click", { bubbles: true, ctrlKey: true }));
