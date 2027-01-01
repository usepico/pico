// A home whose first session holds 35 user messages and over 1000 entries, as the large tests of the
// message rail read them, a second session of one message and a third of two.
import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type { Locator, Page } from "playwright";
import type { TranscriptApi } from "@usepico/transcript/api";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, type Window } from "./electron.ts";
import { openFromTree, panels, promise, resizedTo, settled } from "./layout-window.ts";
import { picoHomeWith, scriptOn, startDaemon } from "./pico.ts";
import { type Files, written } from "./user-plugins.ts";

type NewEntry = (typeof TranscriptApi.actions.write.input.Type)["entries"][number];

export const [long, short, pair] = [
  "01KDVDNA006WS0A7AS7VS1T4S1",
  "01KDVDNA006WS0A7AS7VS1T4S2",
  "01KDVDNA006WS0A7AS7VS1T4S3",
] as const;

const haiku = { provider: "anthropic", model: "claude-haiku-4-5" };
const usage = { input: 10, output: 10, cacheRead: 0, cacheWrite: 0 };

export const messages = [
  "Add a tide table to the harbor dashboard",
  "The ferry times show in UTC, please use the harbor's time zone",
  "Why does the berth map flicker when a boat leaves?",
  "Write a migration that adds a draft depth column to the berths table",
  "Sort the berth list by the boat's arrival time",
  "The pilot schedule export drops the last row",
  "Show the wind speed in knots as well as in km/h",
  "Rename the Quay A berths to match the paper plan",
  "Add a test for a boat that leaves before it arrives",
  "The harbor master wants a daily summary email",
  "Cache the tide table for an hour",
  "Make the berth map work with the keyboard",
  "What does the fuel dock sync job do at midnight?",
  "Split the arrivals page into a list and a detail view",
  "The detail view should show the crew count",
  "Fix the off by one in the berth numbers",
  "Add a dark theme to the harbor dashboard",
  "Remove the old ferry timetable endpoint",
  "Document the pilot schedule format",
  "Handle a boat with no registered name",
  "The customs flag is wrong for boats from Norway",
  "Add a filter for boats over twelve meters",
  "Paginate the arrivals list after fifty rows",
  "Log each berth change with the user who made it",
  "Why is the weather panel slow on the first load?",
  "Show the next tide change in the page title",
  "Let the harbor master pin a berth to the top",
  "Use the shared date helper in the schedule export",
  "Add an empty state for a day with no arrivals",
  "The crane booking form loses its text on a failed save",
  "Add a link from a berth to its history",
  "Write a short README for the dashboard",
  "Check that the arrivals feed still works after the upgrade",
  "Round the draft depth to one decimal",
  "Thanks, ship the harbor dashboard changes as one commit",
];

// The text of the nth message that `turn(n)` writes.
export const said = (n: number) => messages[n - 1] ?? `Message ${n}`;

const paragraphs = (n: number) =>
  [
    `I looked at the harbor dashboard for "${messages[n - 1]?.toLowerCase()}". The change is small and stays inside the berths module.`,
    "The tide table now reads from the same source as the arrivals page, so the two cannot disagree about the time zone.",
    "I added a test for the new behavior and ran the module's tests: all of them pass.",
  ].join("\n\n");

export const turn = (n: number): ReadonlyArray<NewEntry> => {
  const entries: Array<NewEntry> = [
    {
      kind: "input",
      key: `01KDVDNAZ9GMVY4WD7SY5W${String(n).padStart(4, "0")}`,
      data: { from: "pico/server", text: messages[n - 1] ?? `Message ${n}` },
    },
    { kind: "run-start", data: {} },
  ];
  for (let call = 0; call < 14; call++) {
    entries.push(
      {
        kind: "model-result",
        data: {
          _tag: "Reply",
          model: haiku,
          content: [
            { type: "call", id: `c${n}-${call}`, name: "bash", input: { command: "ls berths" } },
          ],
          stop: "end",
          usage,
          seen: 1,
        },
      },
      {
        kind: "tool-result",
        data: { call: `c${n}-${call}`, failed: false, text: "berths.ts\ntides.ts" },
      },
    );
  }
  entries.push(
    {
      kind: "model-result",
      data: {
        _tag: "Reply",
        model: haiku,
        content: [{ type: "text", text: paragraphs(n) }],
        stop: "end",
        usage,
        seen: 1,
      },
    },
    { kind: "run-end", data: { _tag: "Done" } },
  );
  return entries;
};

// Opens a window on the long session, in a home with the given user plugins and settings.
export const railHome = (toml = "", plugins: Readonly<Record<string, Files>> = {}) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(toml);
    for (const [folder, files] of Object.entries(plugins)) yield* written(home.home, folder, files);
    const daemon = yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const project = `${home.dir}/harbor`;
    yield* makeDirectory(project);
    const { id: workspace } = (yield* script("pico/workspaces/create", {
      name: "harbor",
      projects: [project],
    })) as { readonly id: string };
    for (const session of [long, short, pair]) {
      yield* script("pico/loop/create", { id: session, cwd: project, model: haiku });
      yield* script("pico/workspaces/open", { workspace, session });
    }
    for (let n = 1; n <= messages.length; n++)
      yield* script("pico/transcript/write", {
        session: long,
        entries: turn(n) as unknown as Schema.Json,
      });
    yield* script("pico/transcript/write", {
      session: short,
      entries: turn(13) as unknown as Schema.Json,
    });
    for (const n of [4, 5])
      yield* script("pico/transcript/write", {
        session: pair,
        entries: turn(n) as unknown as Schema.Json,
      });
    const window = yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home.home],
      env: envWith(yield* tempDir),
    });
    yield* settled(panels(window), (shown) => shown.length === 1);
    return { home, script, window, page: window.page, project, daemon, workspace };
  });

const userPlugin = (name: string, ui: string): Files => ({
  "package.json": JSON.stringify({
    name: `@acme/${name}`,
    type: "module",
    exports: { ".": "./src/index.ts", "./ui": "./src/ui.ts" },
  }),
  "src/index.ts": `import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { ConversationUiApi } from "@usepico/conversation-ui/api";
import { UiApi } from "@usepico/ui/api";

export default Plugin.define(Plugin.api("acme/${name}", {}), {
  requires: [UiApi, ConversationUiApi],
  setup: () => Effect.succeed({}),
});
`,
  "src/ui.ts": ui,
});

// A strip on the left that fills its place and shows the seq at the reading position it was given.
export const notes = userPlugin(
  "notes-ui",
  `import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import { ConversationUi, SideView } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const View = SideView("acme/notes-ui/strip");
const Strip = Html.component({
  name: "Strip",
  props: View.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.div
      .attr("data-notes-strip", String(h.props.at))
      .attr("data-session", h.props.session)
      .attr("style", "height: 100%; width: 100%; background: rgba(80, 120, 200, 0.25); pointer-events: auto;")
      .children("notes"),
});

export default UiPlugin.define(UiPlugin.api("acme/notes-ui", { features: [View] }), {
  features: View.toLayer(Strip),
  hooks: [
    ConversationUi.hooks.sides.on("extend", (all) => [
      ...all,
      { type: ActionName.make("acme/notes-ui/strip"), side: "left" },
    ]),
  ],
});
`,
);

// Adds an item of notes-ui's type, which a handler may only do for its own plugin.
export const thief = userPlugin(
  "thief-ui",
  `import { ActionName } from "@usepico/kernel-api";
import { ConversationUi } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

export default UiPlugin.define(UiPlugin.api("acme/thief-ui", {}), {
  hooks: [
    ConversationUi.hooks.sides.on("extend", (all) => [
      ...all,
      { type: ActionName.make("acme/notes-ui/other"), side: "right" },
    ]),
  ],
});
`,
);

// Lists one item type twice.
export const twice = userPlugin(
  "twice-ui",
  `import { ActionName } from "@usepico/kernel-api";
import { ConversationUi } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const item = (side: "left" | "right") => ({ type: ActionName.make("acme/twice-ui/strip"), side });

export default UiPlugin.define(UiPlugin.api("acme/twice-ui", {}), {
  hooks: [ConversationUi.hooks.sides.on("extend", (all) => [...all, item("left"), item("right")])],
});
`,
);

// Moves the rail to the left once every plugin has added its items.
export const mover = userPlugin(
  "mover-ui",
  `import { ConversationUi } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

export default UiPlugin.define(UiPlugin.api("acme/mover-ui", {}), {
  hooks: [
    ConversationUi.hooks.sides.on("filter", (all) =>
      all.map((item) =>
        item.type === "pico/message-rail-ui/rail" ? { ...item, side: "left" as const } : item,
      ),
    ),
  ],
});
`,
);

export const rail = {
  nav: '[data-testid="message-rail-ui/rail"]',
  ticks: '[data-testid="message-rail-ui/ticks"]',
  tick: '[data-testid="message-rail-ui/tick"]',
  mark: '[data-testid="message-rail-ui/tick-mark"]',
  list: '[data-testid="message-rail-ui/list"]',
  row: '[data-testid="message-rail-ui/row"]',
  number: '[data-testid="message-rail-ui/row-number"]',
} as const;

export const nav = rail.nav;

export const ticksOf = (where: Page | Locator) => where.getByTestId("message-rail-ui/ticks");

// The tick of the message with this text, as its label says: "Message 3: <text>".
export const tick = (page: Page, text: string, where: Page | Locator = page) =>
  where.getByTestId("message-rail-ui/tick").and(page.getByRole("button", { name: text }));

export const listRow = (page: Page, text: string) =>
  page.getByTestId("message-rail-ui/row").filter({ hasText: text });

// The rail and the conversation as the window shows them: the ticks with their width, which tick is
// current, where each message's row stands below the top of the view, and whether the list is open.
export const look = (page: Page) =>
  promise(() =>
    page.evaluate((ids) => {
      const ticks = [...document.querySelectorAll(`${ids.nav} ${ids.tick}`)];
      const rows = [...document.querySelectorAll(`${ids.nav} ${ids.row}`)];
      const list = document.querySelector(`${ids.nav} ${ids.list}`);
      const scroller = document.querySelector('[aria-label="Conversation"]');
      const users = [...document.querySelectorAll('li[data-type="pico/conversation-ui/user"]')];
      const style = list === null ? null : getComputedStyle(list);
      return {
        ticks: ticks.length,
        current: ticks.findIndex((tick) => tick.getAttribute("aria-current") === "true") + 1,
        wide:
          ticks.findIndex(
            (tick) => tick.querySelector(ids.mark)?.getBoundingClientRect().width === 18,
          ) + 1,
        rows: rows.map((row) => row.textContent ?? ""),
        listPointer: style?.pointerEvents ?? "",
        listShown: style !== null && style.visibility === "visible" && Number(style.opacity) > 0.99,
        offsets: users.map(
          (user) => user.getBoundingClientRect().top - (scroller?.getBoundingClientRect().top ?? 0),
        ),
        scrollTop: scroller?.scrollTop ?? 0,
      };
    }, rail),
  );

export const open = (window: Window, session: string) =>
  Effect.gen(function* () {
    yield* openFromTree(window, session);
    yield* promise(() => window.page.getByRole("textbox", { name: "Message" }).waitFor());
  });

export const closeTo = (actual: number, expected: number, within = 1) =>
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(within);

// Sets the window so that the Panel of the open conversation is about `width` wide.
export const panelOf = (window: Window, width: number) =>
  Effect.gen(function* () {
    let target = 2 * width + 24;
    for (let tries = 0; tries < 4; tries++) {
      yield* resizedTo(window, target, 900);
      const now = yield* promise(() =>
        window.page.evaluate(
          () =>
            document.querySelector('section[aria-label^="Session "]')?.getBoundingClientRect()
              .width ?? 0,
        ),
      );
      if (Math.abs(now - width) <= 1) return now;
      target += 2 * Math.round(width - now);
    }
    return yield* Effect.die(`no window gives a Panel of ${width} px`);
  });
