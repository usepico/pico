// @vitest-environment happy-dom
import { beforeEach, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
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
import automationUi from "@usepico/automation-ui/ui";
import filesUi from "@usepico/files-ui/ui";
import skillsUi from "@usepico/skills-ui/ui";
import { SessionId } from "@usepico/transcript/api";
import modelsUi from "@usepico/models-ui/ui";
import { Entry } from "@usepico/transcript/api";
import { Daemon, Entries, EntriesLoading, UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, withLines } from "@usepico/ui/testing";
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

const s2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T2");

const demo = Schema.decodeSync(Workspace)({
  id: "01KDVDNA006WS0A7AS7VS1W0W1",
  name: "demo",
  projects: ["/tmp/demo"],
  archived: false,
});

const text = [
  "Open",
  "[@harbor-review](mention:pico/skills/skill?id=%2Fh%2Fskills%2Fharbor-review%2FSKILL.md)",
  "[@plan.md](mention:pico/files-tools/file?id=%2Ftmp%2Fdemo%2Fplan.md)",
  `[@Other log](mention:pico/transcript/session?id=${s2})`,
  "[@check](mention:pico/automation/automation?id=acme%2Fci%2Fcheck)",
].join(" ");

const stored = [
  Schema.decodeSync(Entry)({
    seq: 1,
    session: s1,
    at: 1_000,
    kind: "input",
    key: "01KDVDNAZ9GMVY4WD7SY5WN001",
    data: { from: "pico/server", text },
  }),
];

beforeEach(() => {
  HTMLElement.prototype.showPopover = () => {};
  HTMLElement.prototype.hidePopover = () => {};
  window.matchMedia = () => ({ matches: true }) as never;
  Element.prototype.animate = () => ({ onfinish: null, cancel: () => {} }) as never;
});

const settled = (check: () => boolean, expected: string) =>
  Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")).pipe(
    Effect.repeat({ until: check, times: 1_000 }),
    Effect.andThen(() => (check() ? Effect.void : Effect.die(`still not: ${expected}`))),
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
      if (name === "pico/sessions/children" || name.startsWith("pico/automation/"))
        return Stream.make([]);
      return name === "pico/titles/list"
        ? Stream.make([{ session: s1, title: "Harbor" }])
        : Stream.make([s1]);
    },
  } as never);
  const uis = [workspacesUi, conversationUi, composerUi, modelsUi, skillsUi, filesUi, automationUi];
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
  const chips = () => [...pages.querySelectorAll<HTMLElement>("[data-mention]")];
  return { bar, pages, chips };
});

const store = StackStore.layer("a/").pipe(Layer.provide(KeyValueStore.layerMemory));

it.effect(
  "a chip of a sent message on the phone's session page opens the page of what it names on top of the conversation, and Back returns to the conversation, for each of the four kinds",
  () =>
    Effect.gen(function* () {
      const { bar, pages, chips } = yield* phone;
      const buttons = () => [...bar.ownerDocument.querySelectorAll("button")];
      const named = (label: string) => buttons().find((each) => each.textContent === label);
      yield* settled(() => named("Harbor") !== undefined, "the Harbor tab button is shown");
      named("Harbor")?.click();
      yield* settled(() => chips().length === 4, "the conversation shows 4 chips");
      yield* settled(
        () => chips().every((chip) => chip.getAttribute("role") === "link"),
        "every chip is a link",
      );
      expect(chips().map((chip) => chip.getAttribute("aria-label"))).toStrictEqual([
        "harbor-review",
        "plan.md",
        "Other log",
        "check",
      ]);
      const conversationOf = (id: string) =>
        pages.querySelectorAll(`[aria-label="Session ${id}"]`).length;
      const opened: ReadonlyArray<readonly [string, () => boolean]> = [
        [
          "a page titled harbor-review",
          () => bar.textContent?.startsWith("harbor-review") === true,
        ],
        ["a page titled plan.md", () => bar.textContent?.startsWith("plan.md") === true],
        [`the conversation of ${s2}`, () => conversationOf(s2) === 1],
        [
          "the page of acme/ci/check",
          () =>
            bar.textContent?.startsWith("check") === true &&
            pages.textContent?.includes("acme/ci/check") === true,
        ],
      ];
      for (const [at, [expected, check]] of opened.entries()) {
        chips()[at]?.click();
        yield* settled(check, expected);
        buttons()
          .find((each) => each.getAttribute("aria-label") === "Back")
          ?.click();
        yield* settled(
          () => bar.textContent?.startsWith("Open") === true && conversationOf(s2) === 0,
          "Back leaves no conversation of the other session",
        );
        expect(chips()).toHaveLength(4);
      }
    }).pipe(Effect.provide(store), Effect.scoped),
);
