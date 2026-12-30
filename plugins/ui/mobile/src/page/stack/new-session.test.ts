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
import modelsUi from "@usepico/models-ui/ui";
import { Daemon, Drafts, UiPlugin } from "@usepico/ui/client";
import { memoryDrafts, noEntries } from "@usepico/ui/testing";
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
    const services = Layer.mergeAll(
      Query.layer(),
      daemon,
      noEntries,
      Layer.succeedContext(drafts),
      LayoutLive(requests),
      TabsLive(tabs),
      Layer.succeed(UiPlugin.Loaded, {
        changes: Stream.make({ handlers: [], commands: [], sidebars: [], tabs: [] }).pipe(
          Stream.concat(Stream.never),
        ),
        openers: Stream.never,
      }),
    );
    const plugins = yield* Effect.forEach(
      [workspacesUi, conversationUi, composerUi, modelsUi],
      (ui) =>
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
          pickers: [],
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
  "a new session on the phone starts from the tree or the menu, is typed and sent on a page of its own, which takes no focus by itself, and an empty one goes with Back",
  () =>
    Effect.gen(function* () {
      const { press, button, header, pages, calls, kept } = yield* phone;
      const field = () => pages.querySelector("textarea");
      yield* press("New session");
      yield* settled(() => field() !== null);
      expect(pages.querySelector("h2:last-of-type")).not.toBeNull();
      expect(document.activeElement).not.toBe(field());
      expect(yield* kept).toHaveLength(1);
      yield* settled(() => header() === "New session");
      expect(header()).toBe("New session");
      yield* press("Back");
      yield* settled(() => field() === null);
      yield* settled(() => false);
      expect(yield* kept).toStrictEqual([]);

      yield* press("Open a page");
      const entry = () => document.querySelector<HTMLElement>('[role="menuitem"]');
      yield* settled(() => entry()?.textContent === "New session");
      expect(entry()?.textContent).toBe("New session");
      entry()?.click();
      yield* settled(() => field() !== null);
      const area = field();
      if (area === null) return yield* Effect.die("no message field");
      area.value = "hello";
      area.dispatchEvent(new Event("input", { bubbles: true }));
      yield* settled(() => header() === "hello");
      expect(header()).toBe("hello");
      yield* press("Select model");
      yield* settled(() => document.querySelector('[role="option"]') !== null);
      document.querySelector<HTMLElement>('[role="option"]')?.click();
      yield* settled(() => button("Send")?.hasAttribute("disabled") === false);
      yield* press("Send");
      yield* settled(() => calls.length === 3);
      const session = calls[0]?.input["session"];
      const model = { provider: "acme", model: "d-1" };
      expect(calls).toMatchObject([
        { name: "pico/workspaces/open", input: { workspace: demo.id, session } },
        { name: "pico/loop/create", input: { id: session, cwd: "/tmp/demo", model } },
        { name: "pico/loop/send", input: { session, text: "hello" } },
      ]);
      yield* settled(
        () => pages.querySelector(`[aria-label="Session ${String(session)}"]`) !== null,
      );
      expect(field()).toBe(area);
      expect(header()).toBe("hello");
      yield* press("Back");
      yield* settled(() => button("hello") !== undefined);
      expect([header(), button("hello") !== undefined]).toStrictEqual(["Sessions", true]);
    }).pipe(Effect.provide(store), Effect.scoped),
);

it.effect(
  "New pressed while an empty new session still slides away starts another one, which stays, and the one that slides keeps its page until it is gone",
  () =>
    Effect.gen(function* () {
      const { press, pages, kept } = yield* phone;
      window.matchMedia = () => ({ matches: false }) as never;
      const sections = () => pages.querySelectorAll('section[aria-label="New session"]').length;
      const endSlides = Effect.sync(() => {
        for (const end of slides.splice(0)) end();
      });
      yield* press("New session");
      yield* settled(() => sections() === 1 && slides.length > 0);
      yield* endSlides;
      const [first] = yield* kept;
      yield* press("Back");
      yield* settled(() => false);
      expect([sections(), yield* kept]).toStrictEqual([1, [first]]);
      yield* press("New session");
      yield* settled(() => sections() === 1 && slides.length > 2);
      yield* endSlides;
      yield* settled(() => false);
      const left = yield* kept;
      expect(left).toHaveLength(1);
      expect(left[0]?.session).not.toBe(first?.session);
      expect(sections()).toBe(1);
    }).pipe(Effect.provide(store), Effect.scoped),
);

it.effect(
  "a new workspace on the phone is made of a typed path, as there is no folder dialog, and gets the draft",
  () =>
    Effect.gen(function* () {
      const { press, button, calls, kept } = yield* phone;
      yield* press("New session");
      yield* press("Workspace: demo");
      const entry = () =>
        [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
          ({ textContent }) => textContent === "New workspace…",
        );
      yield* settled(() => entry()?.closest("[data-open]") != null);
      entry()?.click();
      yield* settled(() => button("Create") !== undefined);
      expect(button("Choose folder…")).toBeUndefined();
      const label = [...document.querySelectorAll("label")].find(
        ({ textContent }) => textContent === "Folder (optional)",
      );
      const folder = document.querySelector<HTMLInputElement>(`[id="${label?.htmlFor}"]`);
      if (folder === null) return yield* Effect.die("no field for the folder");
      folder.value = "/Users/sam/shop";
      folder.dispatchEvent(new Event("input", { bubbles: true }));
      yield* press("Create");
      yield* settled(() => button("Create") === undefined);
      expect(calls).toStrictEqual([
        { name: "pico/workspaces/create", input: { name: "shop", projects: ["/Users/sam/shop"] } },
      ]);
      expect((yield* kept).map(({ start }) => start?.workspace)).toStrictEqual([shop.id]);
    }).pipe(Effect.provide(store), Effect.scoped),
);

it.effect(
  "a new session on the phone with no workspace opens its page without one, and the first send asks for a workspace and goes once it is made",
  () =>
    Effect.gen(function* () {
      const { press, button, calls, kept, pages } = yield* phoneWith([]);
      yield* press("New session");
      yield* settled(() => pages.querySelector("textarea") !== null);
      expect((yield* kept).map(({ start }) => start?.workspace)).toStrictEqual([null]);
      yield* settled(() => pages.querySelector("h2")?.textContent === "What should we do?");
      expect(pages.querySelector("h2")?.textContent).toBe("What should we do?");
      const area = pages.querySelector("textarea");
      if (area === null) return yield* Effect.die("no message field");
      area.value = "Read the README";
      area.dispatchEvent(new Event("input", { bubbles: true }));
      yield* press("Select model");
      yield* settled(() => document.querySelector('[role="option"]') !== null);
      document.querySelector<HTMLElement>('[role="option"]')?.click();
      yield* settled(() => button("Send")?.hasAttribute("disabled") === false);
      yield* press("Send");
      yield* settled(() => button("Create") !== undefined);
      expect(calls).toStrictEqual([]);
      expect(area.value).toBe("Read the README");
      const label = [...document.querySelectorAll("label")].find(
        ({ textContent }) => textContent === "Folder (optional)",
      );
      const folder = document.querySelector<HTMLInputElement>(`[id="${label?.htmlFor}"]`);
      if (folder === null) return yield* Effect.die("no field for the folder");
      folder.value = "/Users/sam/shop";
      folder.dispatchEvent(new Event("input", { bubbles: true }));
      yield* press("Create");
      yield* settled(() => calls.length === 4);
      expect(calls.map(({ name }) => name)).toStrictEqual([
        "pico/workspaces/create",
        "pico/workspaces/open",
        "pico/loop/create",
        "pico/loop/send",
      ]);
      expect(calls[3]?.input).toMatchObject({ text: "Read the README" });
    }).pipe(Effect.provide(store), Effect.scoped),
);
