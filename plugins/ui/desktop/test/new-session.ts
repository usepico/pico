// A pico with the workspaces demo and site, and what a person does and sees as they start a session in
// the desktop window.
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Window } from "./electron.ts";
import { panels, pickSidebar, promise, settled, textIn } from "./layout-window.ts";
import { type PluginList, picoHomeWith, scriptOn, startDaemon } from "./pico.ts";

const tree = "Sessions";

// `only` is picoHomeWith's list; without it every first-party plugin runs.
export const twoWorkspacesWith = (only?: PluginList) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith("", only);
    const daemon = yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const create = (name: string) =>
      Effect.map(
        script("pico/workspaces/create", { name, projects: [`${home.dir}/${name}`] }),
        (created) => (created as { readonly id: string }).id,
      );
    return { home, daemon, script, demo: yield* create("demo"), site: yield* create("site") };
  });

export const twoWorkspaces = twoWorkspacesWith();

const Sessions = Schema.Array(Schema.Struct({ id: Schema.String }));
const Entries = Schema.Struct({
  entries: Schema.Array(Schema.Struct({ kind: Schema.String, data: Schema.Unknown })),
});
const Input = Schema.Struct({
  text: Schema.String,
  images: Schema.optional(Schema.Array(Schema.Unknown)),
});
const Of = Schema.NullOr(Schema.Struct({ name: Schema.String }));
const Model = Schema.Struct({ model: Schema.Struct({ model: Schema.String }) });

// Every session pico has: its workspace, its model, and each input as its text and number of images.
export const sessionsOf = (home: string) =>
  Effect.gen(function* () {
    const script = yield* scriptOn(home);
    const sessions = yield* Effect.flatMap(
      script("pico/transcript/list", {}),
      Schema.decodeUnknownEffect(Sessions),
    );
    return yield* Effect.forEach(sessions, ({ id: session }) =>
      Effect.gen(function* () {
        const workspace = yield* Effect.flatMap(
          script("pico/workspaces/of", { session }),
          Schema.decodeUnknownEffect(Of),
        );
        const { model } = yield* Effect.flatMap(
          script("pico/loop/model", { session }),
          Schema.decodeUnknownEffect(Model),
        );
        const { entries } = yield* Effect.flatMap(
          script("pico/transcript/read", { session, limit: 100 }),
          Schema.decodeUnknownEffect(Entries),
        );
        const inputs = yield* Effect.forEach(
          entries.filter(({ kind }) => kind === "input"),
          ({ data }) => Schema.decodeUnknownEffect(Input)(data),
        );
        return [
          workspace?.name,
          model.model,
          ...inputs.map(({ text, images = [] }) => `${text} +${images.length}`),
        ].join(" | ");
      }),
    );
  }).pipe(Effect.orDie, Effect.scoped);

// Waits until pico has the sessions, as one is there before its model and its first input are.
export const hasSessions = (home: string, sessions: ReadonlyArray<string>) =>
  settled(sessionsOf(home), (all) => Equal.equals(all, sessions));

const sessionTree = ({ page }: Window) => page.getByRole("navigation", { name: "Sessions" });

export const showSidebarTree = (window: Window) =>
  Effect.andThen(
    settled(panels(window), (shown) => shown.length === 1),
    pickSidebar(window, tree),
  );

// Waits for the tree of a window that has just started, for as long as a slow computer takes.
export const treeShown = (window: Window) =>
  settled(
    promise(() =>
      sessionTree(window).getByTestId("workspaces-ui/group").filter({ visible: true }).count(),
    ),
    (groups) => groups > 0,
    "30 seconds",
  );

// The tree's groups, each as its name and its rows.
export const rowsOf = (window: Window) =>
  promise(() =>
    sessionTree(window)
      .getByTestId("workspaces-ui/group")
      .evaluateAll((groups) =>
        groups.map((group) => [
          group.getAttribute("aria-label"),
          ...[...group.querySelectorAll('[data-testid="workspaces-ui/session-opener"]')].map(
            (row) => row.textContent,
          ),
        ]),
      ),
  );

export const newPage = ({ page }: Window) => {
  const section = page.locator('section[aria-label="New session"]');
  return {
    section,
    field: section.getByRole("textbox", { name: "Message" }),
    heading: section.getByRole("heading"),
    workspace: section.getByRole("button", { name: /^(?:Workspace: |Choose a workspace$)/u }),
    model: section.getByRole("button", { name: /^(?:Model: |Select model)/u }),
    images: section.getByLabel("Attached images").locator("img"),
    unsent: section.getByLabel("Unsent message"),
    send: section.getByRole("button", { name: "Send" }),
  };
};

// What the new session's page shows: its text, model and workspace, and how many images it holds.
export const shownDraft = (window: Window) =>
  promise(async () => {
    const { field, model, workspace, images } = newPage(window);
    return [
      await textIn(field),
      await model
        .getByTestId("models-ui/chip-name")
        .evaluate((label) => [...label.childNodes].map((node) => node.textContent).join(" · ")),
      await workspace.innerText(),
      await images.count(),
    ];
  });

// Waits until the page shows the draft, as the names of its model and workspace can come after its text.
export const showsDraft = (window: Window, draft: Effect.Success<ReturnType<typeof shownDraft>>) =>
  settled(shownDraft(window), (shown) => Equal.equals(shown, draft));

export const focusedName = ({ page }: Window) =>
  promise(() =>
    page.evaluate(
      () =>
        document.activeElement?.getAttribute("aria-label") ??
        document.activeElement?.textContent ??
        "",
    ),
  );

// The button above the groups, as a session without a title is New session too.
export const newButton = (window: Window) =>
  sessionTree(window).getByTestId("workspaces-ui/new-session");

export const pressNew = (window: Window) =>
  promise(async () => {
    await newButton(window).click();
    await newPage(window).field.waitFor();
  });

export const openDraft = (window: Window, name: string) =>
  promise(() =>
    sessionTree(window)
      .getByRole("button", { name: `${name} Draft`, exact: true })
      .click(),
  );

// Waits until the model list shows an option.
export const modelOptionShown = ({ page }: Window) =>
  page.waitForFunction(() =>
    [...document.querySelectorAll('[data-testid="models-ui/option"]')].some(
      (option) =>
        option.getClientRects().length > 0 && getComputedStyle(option).visibility !== "hidden",
    ),
  );

// Chooses the first model the search finds, with the effort the draft has or else the lowest, and ends
// with the key that does.
export const pickModel = (window: Window, search: string) =>
  promise(async () => {
    await newPage(window).model.click();
    await modelOptionShown(window);
    await window.page.getByRole("combobox", { name: "Search models" }).fill(search);
    await window.page.keyboard.press("ArrowRight");
    await window.page.keyboard.press("ArrowLeft");
    await window.page.keyboard.press("Enter");
  });

export const chooseModel = (window: Window, search: string) =>
  Effect.andThen(
    pickModel(window, search),
    promise(() =>
      window.page.getByRole("dialog", { name: "Model" }).waitFor({ state: "detached" }),
    ),
  );

// Chooses the workspace as a mouse does, and waits until the menu is gone.
export const chooseWorkspace = (window: Window, name: string) =>
  promise(async () => {
    await newPage(window).workspace.click();
    await window.page.getByRole("menuitemradio", { name, exact: true }).click();
    await window.page.getByRole("menu").waitFor({ state: "hidden" });
  });

export const send = (window: Window) => promise(() => newPage(window).send.click());

export const tabTitles = ({ page }: Window) =>
  promise(() =>
    page
      .locator(".pico-tab")
      .evaluateAll((tabs) => tabs.flatMap((tab) => (tab as HTMLElement).dataset["tab"] ?? [])),
  );

const Frame = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.optional(Schema.Int),
    requestId: Schema.optional(Schema.Int),
    payload: Schema.optional(Schema.Struct({ action: Schema.optional(Schema.String) })),
  }),
);
const decodeFrame = Schema.decodeUnknownOption(Frame);

// Stands between the window and pico/server once the page has loaded again. After cutAfter, the next call of
// the action reaches pico, and its answer ends the connection instead of reaching the window. While calls
// are held, those of the action stay on their way to pico until release. `answered` counts the held calls
// whose answer has reached the window since.
export const betweenPico = ({ page }: Window) =>
  Effect.gen(function* () {
    let cut: string | undefined;
    let held: string | undefined;
    let waiting: Array<() => void> = [];
    const heldIds = new Set<number>();
    let answered = 0;
    yield* promise(() =>
      page.routeWebSocket(/.*/u, (client) => {
        const server = client.connectToServer();
        let last: number | undefined;
        client.onMessage((message) => {
          const frame = Option.getOrUndefined(decodeFrame(message));
          const action = frame?.payload?.action;
          if (action !== undefined && action === cut) {
            cut = undefined;
            last = frame?.id;
          }
          if (action !== undefined && action === held) {
            if (frame?.id !== undefined) heldIds.add(frame.id);
            waiting.push(() => server.send(message));
          } else server.send(message);
        });
        server.onMessage((message) => {
          const frame = Option.getOrUndefined(decodeFrame(message));
          if (last !== undefined && frame?.requestId === last) void server.close();
          else {
            if (frame?.requestId !== undefined && heldIds.delete(frame.requestId)) answered += 1;
            client.send(message);
          }
        });
        server.onClose(() => void client.close());
      }),
    );
    yield* promise(() => page.reload());
    return {
      cutAfter: (action: string) => Effect.sync(() => void (cut = action)),
      hold: (action: string) => Effect.sync(() => void (held = action)),
      waiting: Effect.sync(() => waiting.length),
      answered: Effect.sync(() => answered),
      release: Effect.sync(() => {
        held = undefined;
        for (const go of waiting) go();
        waiting = [];
      }),
    };
  });

export const typeMessage = (window: Window, text: string) =>
  promise(() => newPage(window).field.fill(text));

// The unsent message of the new session's page, as its lines.
export const unsentLines = (window: Window) =>
  promise(() => newPage(window).unsent.locator("p").allInnerTexts());

// The conversation in the tab, whose session's id a test cannot know.
export const started = ({ page }: Window) => page.locator('section[aria-label^="Session "]');
