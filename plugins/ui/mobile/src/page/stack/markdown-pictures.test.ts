// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Query from "effect/ui/Query";
import composerUi from "@usepico/composer-ui/ui";
import conversationUi from "@usepico/conversation-ui/ui";
import filesUi from "@usepico/files-ui/ui";
import markdownPreviewUi from "@usepico/markdown-preview/ui";
import markdownUi from "@usepico/markdown-ui/ui";
import modelsUi from "@usepico/models-ui/ui";
import { Daemon, UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, noEntries, withLines } from "@usepico/ui/testing";
import { StackStore } from "@usepico/ui-mobile/stack-store";
import { showStack } from "@usepico/ui-mobile/pages";
import {
  LayoutLive,
  type OpenRequest,
  type Plugin,
  Plugins,
  shownTabs,
  TabsLive,
} from "@usepico/ui-page/front-end";
import { Workspace } from "@usepico/workspaces/api";
import workspacesUi from "@usepico/workspaces-ui/ui";

const demo = Schema.decodeSync(Workspace)({
  id: "01KDVDNA006WS0A7AS7VS1W0W1",
  name: "demo",
  projects: ["/tmp/demo"],
  archived: false,
});

const guide = "/tmp/demo/docs/guide.md";
const dock = "/tmp/demo/docs/img/dock.png";
const png = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42,
  0x60, 0x82,
]);
const markdown = "# Guide\n\n![Dock](img/dock.png)\n\n![Gone](img/gone.png)";

const file = (path: string, content: "text" | "image", bytes: Uint8Array, extra = {}) => ({
  _tag: "Found",
  file: { kind: "file", path, size: bytes.length, mtime: 1, version: "v1", content, ...extra },
});

const states: Record<string, unknown> = {
  [guide]: file(guide, "text", new TextEncoder().encode(markdown)),
  [dock]: file(dock, "image", png, { dimensions: { width: 40, height: 20 } }),
  "/tmp/demo/docs/img/gone.png": { _tag: "Missing" },
};
const bytes: Record<string, Uint8Array> = {
  [guide]: new TextEncoder().encode(markdown),
  [dock]: png,
};

const settled = (check: () => boolean, expected: string) =>
  Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")).pipe(
    Effect.repeat({ until: check, times: 1_000 }),
    Effect.andThen(() => (check() ? Effect.void : Effect.die(`still not: ${expected}`))),
  );

const browser = Effect.acquireRelease(
  Effect.sync(() => {
    const own = {
      observer: globalThis.IntersectionObserver,
      url: globalThis.URL,
      bitmap: globalThis.createImageBitmap,
    };
    Element.prototype.animate = () => ({ onfinish: null, cancel: () => {} }) as never;
    globalThis.IntersectionObserver = class {
      readonly listener: (entries: Array<object>) => void;
      constructor(listener: (entries: Array<object>) => void) {
        this.listener = listener;
      }
      observe(target: object) {
        this.listener([{ target, isIntersecting: true }]);
      }
      disconnect() {}
    } as unknown as typeof IntersectionObserver;
    let made = 0;
    globalThis.URL = class extends own.url {
      static override createObjectURL() {
        return `blob:phone/${(made += 1)}`;
      }
      static override revokeObjectURL() {}
    };
    globalThis.createImageBitmap = async () => ({ close: () => undefined }) as ImageBitmap;
    return own;
  }),
  (own) =>
    Effect.sync(() => {
      globalThis.IntersectionObserver = own.observer;
      globalThis.URL = own.url;
      globalThis.createImageBitmap = own.bitmap;
    }),
);

const store = StackStore.layer("a/").pipe(Layer.provide(KeyValueStore.layerMemory));

it.effect(
  "shows the local pictures of a markdown file on the phone's file page, and the reason for one that is missing",
  () =>
    Effect.gen(function* () {
      yield* browser;
      const requests = yield* Queue.unbounded<OpenRequest>();
      const tabs = yield* shownTabs;
      const daemon = Layer.succeed(Daemon, {
        call: (_action: unknown, { path, length }: { path: string; length: number }) => {
          const data = bytes[path];
          return path === "" || data === undefined
            ? Effect.fail({ _tag: "Failed", message: "path must be absolute", invalid: true })
            : Effect.succeed({
                hash: new Bun.CryptoHasher("sha256").update(data.slice(0, length)).digest("hex"),
                from: 0,
                data: data.slice(0, length),
              });
        },
        subscribe: ({ name }: { readonly name: string }, { path }: { readonly path: string }) => {
          if (name === "pico/files-ui/watch") return Stream.make(states[path]);
          if (name === "pico/workspaces/watch") return Stream.make([demo]);
          return Stream.make([]);
        },
      } as never);
      const uis = [
        workspacesUi,
        conversationUi,
        composerUi,
        modelsUi,
        filesUi,
        markdownUi,
        markdownPreviewUi,
      ];
      const drafts = yield* Layer.build(memoryDrafts());
      const services = Layer.mergeAll(
        Query.layer(),
        daemon,
        noEntries,
        Layer.succeedContext(drafts),
        memoryCopies(),
        LayoutLive(requests),
        TabsLive(tabs),
        Layer.succeed(UiPlugin.Loaded, {
          changes: Stream.make({
            handlers: uis.flatMap(({ api, hooks }) =>
              hooks.map((handler) => ({ ...handler, plugin: api.name })),
            ),
            commands: [],
            sidebars: [],
            tabs: [],
          }).pipe(Stream.concat(Stream.never)),
          openers: Stream.never,
        }),
      ).pipe(withLines);
      const plugins = yield* Effect.forEach(uis, (ui) =>
        Effect.map(Layer.build(ui.features.pipe(Layer.provide(services))), (context): Plugin => ({
          _tag: "Loaded",
          plugin: ui.api.name,
          id: "a".repeat(64),
          context,
          replaces: Context.empty(),
          tabs: ui.tabs,
          openers: ui.openers.pipe(Stream.provide(services)),
          sidebars: ui.sidebars,
          titles: ui.titles.map(({ key, of }) => ({
            key,
            of:
              typeof of === "string"
                ? of
                : (props: unknown) => of(props).pipe(Stream.provide(services)),
          })),
          marks: [],
          hooks: ui.hooks,
          stylesheet: "",
          commands: [],
          presets: [],
          bar: [],
          hold: Effect.succeed(true),
        })),
      );
      const [bar, pages] = [document.createElement("header"), document.createElement("main")];
      document.body.replaceChildren(bar, pages);
      yield* showStack(
        {
          bar,
          pages,
          hosts: () => {},
          atRoot: () => Effect.succeed(false),
          host: Stream.empty,
          openSession: Stream.empty,
          hasSession: () => Effect.never,
        },
        requests,
        tabs,
      ).pipe(
        Effect.provideService(
          Plugins,
          Plugins.of({ plugins: Stream.make(plugins), settled: Effect.void }),
        ),
        Effect.provideContext(drafts),
      );
      yield* Queue.offer(requests, {
        feature: "pico/files-ui/file-page",
        props: { path: guide },
        where: "tab",
        caller: null,
      });
      yield* settled(() => pages.querySelector("img") !== null, "the Dock picture is drawn");
      expect(pages.querySelector("img")?.getAttribute("alt")).toBe("Dock");
      yield* settled(
        () => pages.textContent?.includes("Gone (file not found)") === true,
        "the reason for the missing picture",
      );
      expect(pages.querySelectorAll('[role="alert"]').length).toBe(0);
    }).pipe(Effect.provide(store), Effect.scoped),
);
