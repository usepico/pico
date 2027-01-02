// @vitest-environment happy-dom
import { beforeEach, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import * as Query from "effect/ui/Query";
import composerUi from "@usepico/composer-ui/ui";
import conversationUi from "@usepico/conversation-ui/ui";
import { outlined } from "@usepico/conversation-ui/outline";
import { s1 } from "@usepico/conversation-ui/testing";
import modelsUi from "@usepico/models-ui/ui";
import { Entry } from "@usepico/transcript/api";
import { Daemon, Entries, EntriesLoading, UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, withLines } from "@usepico/ui/testing";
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
import { savedStack } from "../../../test/stack.ts";

const demo = Schema.decodeSync(Workspace)({
  id: "01KDVDNA006WS0A7AS7VS1W0W1",
  name: "demo",
  projects: ["/tmp/demo"],
  archived: false,
});

const title = '"Run the slow test suite" failed (pico/shell, job 7)';
const rest = "FAILED-LINE-1\nFAILED-LINE-2";

const notice = (seq: number, from: string, text: string) =>
  Schema.decodeSync(Entry)({
    seq,
    session: s1,
    at: seq * 1_000,
    kind: "input",
    key: `01KDVDNAZ9GMVY4WD7SY5WN00${seq}`,
    data: { from, text, notice: true },
  });

const stored = [
  notice(1, "pico/jobs", `${title}\n${rest}`),
  notice(2, "pico/jobs", `${title}\n${rest}`),
  notice(3, "acme/watch", "build 7 is green"),
];

beforeEach(() => {
  HTMLElement.prototype.showPopover = () => {};
  HTMLElement.prototype.hidePopover = () => {};
  window.matchMedia = () => ({ matches: true }) as never;
  Element.prototype.animate = () => ({ onfinish: null, cancel: () => {} }) as never;
});

const settled = (check: () => boolean) =>
  Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")).pipe(
    Effect.repeat({ until: check, times: 1_000 }),
  );

// The phone over a device that holds the outline of the session and fetches the rest of an entry
// when asked, once the latch is open and while the connection is up.
const phone = Effect.gen(function* () {
  const requests = yield* Queue.unbounded<OpenRequest>();
  const tabs = yield* shownTabs;
  const held = yield* SubscriptionRef.make<ReadonlyArray<Entry>>(stored.map(outlined));
  const online = yield* SubscriptionRef.make(true);
  const answering = yield* Latch.make(true);
  const asked: Array<ReadonlyArray<number>> = [];
  const entries = Layer.succeed(
    Entries,
    Entries.of({
      of: () => SubscriptionRef.changes(held),
      latest: () => Stream.never,
      load: (_session, seqs) =>
        SubscriptionRef.changes(online).pipe(
          Stream.switchMap((connected) =>
            connected
              ? Stream.concat(
                  Stream.succeed<EntriesLoading | null>(EntriesLoading.Loading()),
                  Stream.fromEffect(
                    Effect.suspend(() => {
                      asked.push(seqs);
                      return answering.whenOpen(
                        SubscriptionRef.update(held, (now) =>
                          now.map((each) =>
                            seqs.includes(each.seq)
                              ? (stored.find(({ seq }) => seq === each.seq) ?? each)
                              : each,
                          ),
                        ).pipe(Effect.as(null)),
                      );
                    }),
                  ),
                )
              : Stream.succeed(EntriesLoading.Offline()),
          ),
          Stream.takeUntil((loading) => loading === null || loading._tag === "Failed"),
        ),
    }),
  );
  const daemon = Layer.succeed(Daemon, {
    call: () => Effect.succeed([]),
    subscribe: ({ name }: { readonly name: string }) => {
      if (name === "pico/workspaces/watch") return Stream.make([demo]);
      if (name === "pico/sessions/children") return Stream.make([]);
      return name === "pico/titles/list"
        ? Stream.make([{ session: s1, title: "Harbor" }])
        : Stream.make([s1]);
    },
  } as never);
  const uis = [workspacesUi, conversationUi, composerUi, modelsUi];
  const drafts = yield* Layer.build(memoryDrafts());
  const services = Layer.mergeAll(
    Query.layer(),
    daemon,
    entries,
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
  const rows = () => [
    ...pages.querySelectorAll<HTMLElement>('li[data-type="pico/conversation-ui/notice"]'),
  ];
  const toggle = (row: HTMLElement) => row.querySelector("button");
  return { bar, pages, rows, toggle, asked, answering, online };
});

const store = savedStack();

it.effect(
  "a notice on the phone's session page shows its first line, loads the rest when opened and not again, says it waits for pico when pico is stopped, and keeps what it loaded",
  () =>
    Effect.gen(function* () {
      const { bar, rows, toggle, asked, answering, online } = yield* phone;
      const opener = () =>
        [...bar.ownerDocument.querySelectorAll("button")].find(
          (each) => each.textContent === "Harbor",
        );
      yield* settled(() => opener() !== undefined);
      opener()?.click();
      yield* settled(() => rows().length === 3);
      const [first, second, plain] = rows();
      if (first === undefined || second === undefined || plain === undefined)
        return yield* Effect.die("no notice rows");

      expect([first, second].map((row) => toggle(row)?.textContent)).toStrictEqual([title, title]);
      expect(plain.textContent).toBe("build 7 is green from acme/watch");
      expect(plain.querySelector("button")).toBeNull();
      expect(first.textContent).not.toContain("FAILED-LINE");
      yield* settled(() => false);
      expect(asked).toStrictEqual([]);

      yield* answering.close;
      toggle(first)?.click();
      yield* settled(() => first.textContent?.includes("Loading…") === true);
      expect(first.querySelector("pre")).toBeNull();
      yield* answering.open;
      yield* settled(() => first.querySelector("pre") !== null);
      expect(first.querySelector("pre")?.textContent).toBe(rest);
      expect(first.textContent).toContain("from pico/jobs");

      toggle(first)?.click();
      yield* settled(() => first.querySelector("pre") === null);
      toggle(first)?.click();
      yield* settled(() => first.querySelector("pre") !== null);
      yield* settled(() => false);
      expect(asked).toStrictEqual([[1]]);

      yield* SubscriptionRef.set(online, false);
      toggle(second)?.click();
      yield* settled(() => second.textContent?.includes("Available when connected") === true);
      expect(second.textContent).toContain("Not loaded");
      expect(second.querySelector("pre")).toBeNull();
      expect(first.querySelector("pre")?.textContent).toBe(rest);

      yield* SubscriptionRef.set(online, true);
      yield* settled(() => second.querySelector("pre") !== null);
      expect(second.querySelector("pre")?.textContent).toBe(rest);
      expect(second.textContent).not.toContain("Available when connected");
      expect(asked).toStrictEqual([[1], [2]]);
    }).pipe(Effect.provide(store), Effect.scoped),
);
