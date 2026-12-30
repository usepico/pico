// @vitest-environment happy-dom
import { beforeEach, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import * as Query from "effect/ui/Query";
import composerUi from "@usepico/composer-ui/ui";
import conversationUi from "@usepico/conversation-ui/ui";
import imagesUi from "@usepico/images-ui/ui";
import markdownUi from "@usepico/markdown-ui/ui";
import modelsUi from "@usepico/models-ui/ui";
import { Daemon, Drafts, Entries, UiPlugin } from "@usepico/ui/client";
import { memoryDrafts } from "@usepico/ui/testing";
import { Entry, SessionId } from "@usepico/transcript/api";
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
import { Workspace, WorkspaceId } from "@usepico/workspaces/api";
import workspacesUi from "@usepico/workspaces-ui/ui";

const demo = Schema.decodeSync(Workspace)({
  id: "01KDVDNA006WS0A7AS7VS1W0W1",
  name: "demo",
  projects: ["/tmp/demo"],
  archived: false,
});
const shop = { ...demo, id: WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W2") };
const delta = { provider: "acme", model: "d-1", name: "Delta", contextWindow: null, efforts: [] };

// Ends each slide a page was asked to make, once the test lets pages slide.
let slides: Array<() => void> = [];

beforeEach(() => {
  HTMLElement.prototype.showPopover = () => {};
  HTMLElement.prototype.hidePopover = () => {};
  window.matchMedia = () => ({ matches: true }) as never;
  slides = [];
  Element.prototype.animate = () => {
    const animation = { onfinish: null as (() => void) | null, cancel: () => {} };
    slides.push(() => animation.onfinish?.());
    return animation as never;
  };
});

const settled = (check: () => boolean) =>
  Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")).pipe(
    Effect.repeat({ until: check, times: 1_000 }),
  );

// The phone with pico's own front ends for the tree, the conversation, its message field and its model,
// over a pico with the workspaces given that records its calls.
// A 1x1 PNG.
const pixel = Uint8Array.fromBase64(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/VscvDQAAAABJRU5ErkJggg==",
);

// The entries of every session: one reply whose text has an image, with the embed of its copy.
const replies = Layer.succeed(
  Entries,
  Entries.of({
    of: (session) =>
      Stream.make([
        Schema.decodeSync(Entry)({
          seq: 5,
          session,
          at: 1000,
          kind: "model-result",
          key: null,
          data: {
            _tag: "Reply",
            content: [{ type: "text", text: "Here: ![shot](/w/shot.png) done" }],
            embeds: [
              {
                path: "/w/shot.png",
                type: "pico/images-ui/image",
                data: {
                  session: SessionId.make(session),
                  hash: "a".repeat(64),
                  mime: "image/png",
                  width: 1,
                  height: 1,
                },
              },
            ],
          },
        }),
      ]).pipe(Stream.concat(Stream.never)),
    latest: () => Stream.never,
    load: () => Stream.never,
  }),
);

const uis = [workspacesUi, conversationUi, composerUi, modelsUi, markdownUi, imagesUi];

const phoneWith = (open: ReadonlyArray<Workspace>) =>
  Effect.gen(function* () {
    const requests = yield* Queue.unbounded<OpenRequest>();
    const tabs = yield* shownTabs;
    const sessions = yield* SubscriptionRef.make<
      ReadonlyArray<{ readonly session: string; readonly title: string | null }>
    >([]);
    const calls: Array<{ readonly name: string; readonly input: Record<string, unknown> }> = [];
    const answers: Record<string, unknown> = {
      "pico/models/list": [delta],
      "pico/workspaces/create": { id: shop.id },
      "pico/workspaces/open": { _tag: "Opened", cwd: "/tmp/demo" },
      "pico/loop/create": { _tag: "Created" },
      "pico/loop/send": { _tag: "Sent", seq: 2 },
      "pico/images/read": { mime: "image/png", data: pixel },
    };
    const daemon = Layer.succeed(Daemon, {
      call: ({ name }: { readonly name: string }, input: Record<string, unknown>) =>
        Effect.gen(function* () {
          if (name !== "pico/models/list") calls.push({ name, input });
          if (name === "pico/loop/create")
            yield* SubscriptionRef.set(sessions, [{ session: String(input["id"]), title: null }]);
          if (name === "pico/loop/send")
            yield* SubscriptionRef.set(sessions, [
              { session: String(input["session"]), title: String(input["text"]) },
            ]);
          return answers[name];
        }),
      subscribe: ({ name }: { readonly name: string }) => {
        if (name === "pico/workspaces/watch") return Stream.make(open);
        if (name === "pico/sessions/children") return Stream.make([]);
        const all = SubscriptionRef.changes(sessions);
        return name === "pico/titles/list"
          ? all
          : Stream.map(all, (each) => each.map(({ session }) => session));
      },
    } as never);
    const drafts = yield* Layer.build(memoryDrafts());
    const handlers = uis.flatMap(({ api, hooks }) =>
      hooks.map((handler) => ({ ...handler, plugin: api.name })),
    );
    const services = Layer.mergeAll(
      Query.layer(),
      daemon,
      replies,
      Layer.succeedContext(drafts),
      LayoutLive(requests),
      TabsLive(tabs),
      Layer.succeed(UiPlugin.Loaded, {
        changes: Stream.make({ handlers, commands: [], sidebars: [], tabs: [] }).pipe(
          Stream.concat(Stream.never),
        ),
      }),
    );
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
    yield* showStack({ bar, pages, pair: () => {} }, requests, tabs).pipe(
      Effect.provideService(Plugins, Plugins.of({ plugins: Stream.make(plugins) })),
      Effect.provideContext(drafts),
    );
    const button = (label: string) =>
      [...document.querySelectorAll("button")].find(
        (each) =>
          !each.hidden &&
          each.closest("[inert]") === null &&
          (each.getAttribute("aria-label") ?? each.textContent) === label,
      );
    const press = (label: string) =>
      Effect.gen(function* () {
        yield* settled(() => button(label) !== undefined);
        if (button(label) === undefined) return yield* Effect.die(`no button is called ${label}`);
        button(label)?.click();
      });
    const kept = Context.get(drafts, Drafts).all.pipe(
      Stream.runHead,
      Effect.map(Option.getOrElse(() => [])),
    );
    const header = () => bar.querySelector("h1")?.textContent;
    return { press, button, header, pages, calls, kept };
  });

const phone = phoneWith([demo]);

const store = StackStore.layer("a/").pipe(Layer.provide(KeyValueStore.layerMemory));

it.effect(
  "shows the picture of a reply between its words on the phone's session page",
  () =>
    Effect.gen(function* () {
      const { press, button, header, pages } = yield* phone;
      yield* press("New session");
      const field = () => pages.querySelector("textarea");
      yield* settled(() => field() !== null);
      const area = field();
      if (area === null) return yield* Effect.die("no message field");
      area.value = "show me";
      area.dispatchEvent(new Event("input", { bubbles: true }));
      yield* settled(() => header() === "show me");
      yield* press("Select model");
      yield* settled(() => document.querySelector('[role="option"]') !== null);
      document.querySelector<HTMLElement>('[role="option"]')?.click();
      yield* settled(() => button("Send")?.hasAttribute("disabled") === false);
      yield* press("Send");
      const shown = () => pages.querySelector('[aria-label="Agent"] p');
      yield* settled(() => shown()?.querySelector("img") != null);
      expect(
        [...(shown()?.childNodes ?? [])].map((node) =>
          node instanceof Element
            ? (node.querySelector("img")?.getAttribute("alt") ?? "?")
            : node.textContent,
        ),
      ).toStrictEqual(["Here: ", "shot", " done"]);
    }).pipe(Effect.provide(store), Effect.scoped),
);
