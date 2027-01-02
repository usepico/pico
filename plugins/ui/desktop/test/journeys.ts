// What the whole-product journeys share: a home and a window that run every first-party plugin, and the check
// that ends each journey. A journey names only the items it made itself. It never lists what plugins add,
// such as buttons, tabs, menu rows or prompt parts, so a new plugin cannot break it.
import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Locator } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import type { Window } from "./electron.ts";
import { historyOf } from "./history-page-home.ts";
import { mod, press } from "./keys-home.ts";
import { launch, promise, settled } from "./layout-window.ts";
import { boxOf } from "./palette-home.ts";
import { picoHomeWith, scriptOn, startDaemon } from "./pico.ts";

export const model = { provider: "anthropic", model: "claude-fable-5" };

// A home with nothing in it, as a first start finds it, and its daemon.
export const emptyHome = Effect.gen(function* () {
  const home = yield* picoHomeWith();
  const daemon = yield* startDaemon(home);
  return { home, daemon, script: yield* scriptOn(home.home) };
});

type Script = Effect.Success<typeof emptyHome>["script"];

// A home whose workspace demo holds a session that was made through pico's own actions.
export const homeWithSession = (session: string) =>
  Effect.gen(function* () {
    const made = yield* emptyHome;
    const project = `${made.home.dir}/demo`;
    yield* makeDirectory(project);
    const { id } = (yield* made.script("pico/workspaces/create", {
      name: "demo",
      projects: [project],
    })) as { readonly id: string };
    yield* made.script("pico/loop/create", { id: session, cwd: project, model });
    yield* made.script("pico/workspaces/open", { workspace: id, session });
    return { ...made, project };
  });

// A window on the home. launch returns once the page exists, and Playwright keeps the page's console messages
// and errors from its start, so nothing a plugin logs while the page starts is lost.
export const openWindow = (home: string, userData?: string) =>
  Effect.gen(function* () {
    return yield* launch(home, userData ?? (yield* tempDir));
  });

// What the window logged as an error or reported as an uncaught one since it opened. Playwright keeps the
// last 200 console messages of the page, across its navigations.
const loggedProblems = ({ page }: Window) =>
  promise(async () => [
    ...(await page.consoleMessages({ filter: "all" }))
      .filter((message) => message.type() === "error")
      .map((message) => `console: ${message.text()}`),
    ...(await page.pageErrors({ filter: "all" })).map((error) => `page: ${error.message}`),
  ]);

// The errors the window shows now: plugins mark one with role="alert".
export const shownAlerts = ({ page }: Window) =>
  promise(async () =>
    (await page.getByRole("alert").allInnerTexts()).filter((text) => text.trim() !== ""),
  );

const Started = Schema.Struct({
  plugins: Schema.Array(
    Schema.Struct({
      package: Schema.String,
      status: Schema.Struct({
        _tag: Schema.String,
        reason: Schema.optional(Schema.String),
        problem: Schema.optional(Schema.Boolean),
      }),
    }),
  ),
});

const Switches = Schema.Struct({
  plugins: Schema.Array(Schema.Struct({ package: Schema.String })),
});

const listed = (script: Script) =>
  Effect.flatMap(script("pico/daemon/plugins", {}), Schema.decodeUnknownEffect(Started)).pipe(
    Effect.orDie,
  );

// The plugins the daemon turned off for a problem. One that pico.toml or the plugin turned off by choice has
// problem false, and is not listed: the default of an empty pico.toml leaves pico/relay, pico/hold-runs and pico/restricted-ui off, and what requires them.
const failedPlugins = (script: Script) =>
  Effect.gen(function* () {
    const { plugins } = yield* listed(script);
    expect(plugins.length).toBeGreaterThan(10);
    return plugins.flatMap(({ package: name, status }) =>
      status._tag === "Off" && status.problem === true ? [`${name}: ${status.reason}`] : [],
    );
  });

// Opens a page from the search box by the option whose name is exactly the page's, in the Pages group, so that a
// plugin whose page has a longer name does not take its place.
const openPage = (window: Window, name: string) =>
  Effect.gen(function* () {
    const { page } = window;
    yield* press(window, mod("k"));
    yield* promise(() => boxOf(window).waitFor());
    yield* promise(() => page.keyboard.type(name));
    const option = boxOf(window)
      .getByRole("group", { name: "Pages", exact: true })
      .getByTestId("palette-ui/option")
      .filter({ has: page.getByText(name, { exact: true }) });
    yield* promise(() => option.click());
    yield* promise(() => boxOf(window).waitFor({ state: "hidden" }));
  });

export const openHistoryPage = (window: Window) =>
  Effect.gen(function* () {
    yield* openPage(window, "History");
    yield* promise(() => historyOf(window).waitFor());
  });

// The lines the Plugins tab writes on a row for a plugin that failed: "Off: <reason>" for one that the daemon
// turned off for a problem, and "Its UI did not load: <reason>" for one whose UI this window could not load.
// The tab hears the window's load failures from a stream that answers at once with the current list, and draws
// a row only after a round trip to pico, so it waits until the row of every plugin pico lists is drawn.
const failureLines = (window: Window, script: Script) =>
  Effect.gen(function* () {
    const { page } = window;
    const { plugins } = yield* Effect.flatMap(
      script("pico/daemon/switches", {}),
      Schema.decodeUnknownEffect(Switches),
    ).pipe(Effect.orDie);
    yield* openPage(window, "Plugins");
    const rows = page.getByTestId("settings-ui/plugin");
    yield* settled(
      promise(() => rows.count()),
      (drawn) => drawn === plugins.length,
      "30 seconds",
    );
    const lines = yield* promise(() =>
      page.getByTestId("settings-ui/plugin").locator('[id$=":why"]').allInnerTexts(),
    );
    return lines.filter((line) => /^(?:Off: |Its UI did not load)/u.test(line));
  });

// The window shows no error now and has logged none, and the daemon reports no failed plugin.
export const quiet = (script: Script, window: Window) =>
  Effect.gen(function* () {
    expect(yield* failedPlugins(script)).toStrictEqual([]);
    expect(yield* shownAlerts(window)).toStrictEqual([]);
    expect(yield* loggedProblems(window)).toStrictEqual([]);
  });

// Holds for any set of plugins: quiet, no row in the Plugins tab says its plugin failed, and quiet again once
// the tab is open, so that an error logged while it opens is seen.
export const nothingFailed = (script: Script, window: Window) =>
  Effect.gen(function* () {
    yield* quiet(script, window);
    expect(yield* failureLines(window, script)).toStrictEqual([]);
    yield* quiet(script, window);
  });

export const conversationOf = ({ page }: Window, session: string) =>
  page.locator(`section[aria-label="Session ${session}"]`);

export const fieldIn = (section: Locator) => section.getByRole("textbox", { name: "Message" });

let sent = 0;

// Sends each text to the session through pico's actions, as a script or another device would, and waits until
// each run has ended.
export const talk = (script: Script, session: string, texts: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    for (const text of texts) {
      sent += 1;
      const before = yield* ended(script, session);
      yield* script("pico/loop/send", {
        session,
        id: `01KDVDNAZ9GMVY4WD7SY5WW${String(sent).padStart(3, "0")}`,
        text,
      });
      yield* settled(ended(script, session), (runs) => runs === before + 1, "30 seconds");
    }
  });

const Read = Schema.Struct({
  entries: Schema.Array(Schema.Struct({ kind: Schema.String })),
});

const ended = (script: Script, session: string) =>
  Effect.map(
    Effect.flatMap(
      script("pico/transcript/read", { session, limit: 10_000 }),
      Schema.decodeUnknownEffect(Read),
    ).pipe(Effect.orDie),
    ({ entries }) => entries.filter(({ kind }) => kind === "run-end").length,
  );

// A request the fake model was sent, as the text it holds.
export const textOf = (body: unknown) =>
  Effect.orDie(Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))(body));

// Waits until the fake model was asked a request that holds the text, as its run is open from then on.
export const requestHolding = (requests: ReadonlyArray<{ readonly body: unknown }>, text: string) =>
  settled(
    Effect.map(
      Effect.forEach(requests, ({ body }) => textOf(body)),
      (all) => all.some((each) => each.includes(text)),
    ),
    Boolean,
    "30 seconds",
  );
