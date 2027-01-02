import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import * as Query from "effect/ui/Query";
import composerUi from "@usepico/composer-ui/ui";
import conversationUi from "@usepico/conversation-ui/ui";
import modelsUi from "@usepico/models-ui/ui";
import { Daemon, Drafts, type Entries, UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, noEntries, withLines } from "@usepico/ui/testing";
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

export const settled = (check: () => boolean) =>
  Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")).pipe(
    Effect.repeat({ until: check, times: 1_000 }),
  );

export const demo = Schema.decodeSync(Workspace)({
  id: "01KDVDNA006WS0A7AS7VS1W0W1",
  name: "demo",
  projects: ["/tmp/demo"],
  archived: false,
});
export const shop = { ...demo, id: WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W2") };
const delta = { provider: "acme", model: "d-1", name: "Delta", contextWindow: null, efforts: [] };

export interface PhoneOptions {
  readonly uis?: ReadonlyArray<UiPlugin.Defined>;
  readonly entries?: Layer.Layer<Entries>;
  readonly answers?: Record<string, unknown>;
  // What each subscription answers, by action name, in place of the phone's own empty lists.
  readonly streams?: Record<string, Stream.Stream<unknown>>;
}

// The questions the tree asks about a session, which are not what a test of a send or a create counts.
const reads = new Set(["pico/models/list", "pico/workspaces/of", "pico/sessions/parent"]);

// The phone with the front ends given, pico's own for the tree, the conversation, its message field
// and its model unless told otherwise, over a pico with the workspaces given that records its calls.
export const phoneWith = (open: ReadonlyArray<Workspace>, options: PhoneOptions = {}) =>
  Effect.gen(function* () {
    const uis = options.uis ?? [workspacesUi, conversationUi, composerUi, modelsUi];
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
      ...options.answers,
    };
    const daemon = Layer.succeed(Daemon, {
      call: ({ name }: { readonly name: string }, input: Record<string, unknown>) =>
        Effect.gen(function* () {
          if (!reads.has(name)) calls.push({ name, input });
          if (name === "pico/loop/create")
            yield* SubscriptionRef.set(sessions, [{ session: String(input["id"]), title: null }]);
          if (name === "pico/loop/send")
            yield* SubscriptionRef.set(sessions, [
              { session: String(input["session"]), title: String(input["text"]) },
            ]);
          return answers[name];
        }),
      subscribe: ({ name }: { readonly name: string }) => {
        const given = options.streams?.[name];
        if (given !== undefined) return given;
        if (name === "pico/workspaces/watch") return Stream.make(open);
        if (name === "pico/sessions/children") return Stream.make([]);
        if (name === "pico/loop/states") return Stream.make([]);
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
      options.entries ?? noEntries,
      Layer.succeedContext(drafts),
      memoryCopies(),
      LayoutLive(requests),
      TabsLive(tabs),
      Layer.succeed(UiPlugin.Loaded, {
        changes: Stream.make({ handlers, commands: [], sidebars: [], tabs: [] }).pipe(
          Stream.concat(Stream.never),
        ),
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
    return { press, button, header, pages, calls, kept, requests };
  });
