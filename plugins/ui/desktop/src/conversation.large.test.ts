import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp, quit, type Window } from "../test/electron.ts";
import { openFromMenu, panels, promise, settled, texts } from "../test/layout-window.ts";
import { makeDirectory, readFile, writeFile } from "../test/daemon.ts";
import {
  FirstParty,
  picoHomeWith,
  replyTo,
  scriptOn,
  startDaemon,
  toolDone,
} from "../test/pico.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const s0 = "01KDVDNA006WS0A7AS7VS1T4S0";
const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const s2 = "01KDVDNA006WS0A7AS7VS1T4S2";
const s3 = "01KDVDNA006WS0A7AS7VS1T4S3";
const s4 = "01KDVDNA006WS0A7AS7VS1T4S4";
const tree = "pico/workspaces-ui/tree";
const conversation = "pico/conversation-ui/conversation";
const user = "pico/conversation-ui/user";
const assistant = "pico/conversation-ui/assistant";
const steps = "pico/conversation-ui/steps";
const entryRow = "pico/conversation-ui/entry";

let inputs = 0;
const inputId = () => `01KDVDNAZ9GMVY4WD7SY5WX${String(++inputs).padStart(3, "0")}`;

type Script = Effect.Success<ReturnType<typeof scriptOn>>;

const created = (script: Script, id: string, cwd: string) =>
  script("pico/loop/create", { id, cwd, model });

const opened = (script: Script, workspace: string, session: string) =>
  script("pico/workspaces/open", { workspace, session });

const send = (script: Script, session: string, text: string) =>
  script("pico/loop/send", { session, id: inputId(), text });

const written = (
  script: Script,
  session: string,
  kind: string,
  data: { readonly [key: string]: string | number },
) => script("pico/transcript/write", { session, entries: [{ kind, data }] });

// Waits until the session has as many run-end entries as runs.
const runsEnded = (script: Script, session: string, runs: number) =>
  settled(
    Effect.map(script("pico/transcript/read", { session, limit: 1000 }), (read) =>
      (read as { readonly entries: ReadonlyArray<{ readonly kind: string }> }).entries.filter(
        ({ kind }) => kind === "run-end",
      ),
    ),
    (ends) => ends.length >= runs,
  );

const launch = (home: string, userData: string) =>
  Effect.gen(function* () {
    return yield* openApp(yield* BuiltApp, {
      userData,
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
  });

// Each group of the tree as its heading and its sessions' ids.
const treeShown = ({ page }: Window) =>
  promise(() =>
    page
      .locator('nav[aria-label="Sessions"]')
      .evaluate((nav) =>
        [...nav.querySelectorAll(":scope > section")].map((group) => [
          group.querySelector("h2")?.textContent ?? "",
          ...[...group.querySelectorAll(":scope > ul > li > button > code")].map(
            (id) => id.textContent ?? "",
          ),
        ]),
      ),
  );

const conversationOf = ({ page }: Window, session: string) =>
  page.locator(`section[aria-label="Session ${session}"]`);

const rowsOf = (window: Window, session: string) =>
  conversationOf(window, session).locator('[aria-label="Conversation"] > ol > li');

// Each row of the session's conversation as its type and its text.
const rowsShown = (window: Window, session: string) =>
  promise(() =>
    rowsOf(window, session).evaluateAll((rows) =>
      rows.map((row) => ({
        type: row.getAttribute("data-type") ?? "",
        text: (row as HTMLElement).innerText.replaceAll(/\s+/gu, " ").trim(),
      })),
    ),
  );

const clickSession = ({ page }: Window, session: string) =>
  promise(() =>
    page.locator('nav[aria-label="Sessions"]').getByRole("button", { name: session }).click(),
  );

const shownWithin = (window: Window, session: string, text: string, timeout: number) =>
  promise(() => rowsOf(window, session).filter({ hasText: text }).first().waitFor({ timeout }));

const statusOf = ({ page }: Window) =>
  promise(() => page.locator("#root").getByRole("status").innerText());

// Every message the window's console gets from now on.
const consoleOf = ({ page }: Window) =>
  Effect.sync(() => {
    const messages: Array<string> = [];
    page.on("console", (message) => messages.push(message.text()));
    return messages;
  });

// A workspace demo holding s1 and then s2, s1 with one message the model answered, and s0 in no
// workspace, on a home whose pico.toml has the extra tables.
const demoHome = (extraToml = "") =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(extraToml);
    const daemon = yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const project = `${home.dir}/demo`;
    yield* makeDirectory(project);
    const { id: demo } = (yield* script("pico/workspaces/create", {
      name: "demo",
      projects: [project],
    })) as { readonly id: string };
    for (const session of [s1, s2]) {
      yield* created(script, session, project);
      yield* opened(script, demo, session);
    }
    yield* created(script, s0, home.dir);
    yield* send(script, s1, "first");
    return { home, daemon, script, demo, project };
  });

// The rows of s1 in a demoHome.
const firstAnswered = [
  { type: user, text: "User first" },
  { type: assistant, text: `Agent ${replyTo("first")}` },
];

// Opens the tree from the + menu and s1's conversation beside it.
const openS1 = (window: Window) =>
  Effect.gen(function* () {
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* openFromMenu(window, 0, tree);
    yield* clickSession(window, s1);
    yield* settled(panels(window), (layout) => layout.length === 2);
    yield* shownWithin(window, s1, replyTo("first"), 5_000);
  });

// What the + menu of the window's one Panel says about the Features the window chose.
const menuNotices = (window: Window) =>
  Effect.gen(function* () {
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* promise(() => window.page.getByRole("button", { name: "Open a tab" }).click());
    yield* promise(() => window.page.getByRole("menuitem", { name: tree }).waitFor());
    const notices = yield* texts(window.page.locator(".pico-menu-notice"));
    yield* promise(() => window.page.keyboard.press("Escape"));
    return notices;
  });

const enabled = (name: string, on: boolean) => `[plugins."${name}"]\nenabled = ${on}\n`;

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("pico/workspaces-ui and pico/conversation-ui in the desktop window", (it) => {
  it.effect(
    "offers the session tree in the + menu and keeps it live without child sessions, opens a clicked session's conversation beside it or focuses the one open, and shows a sent message and the model's reply",
    () =>
      Effect.gen(function* () {
        const { home, script, demo, project } = yield* demoHome();
        const window = yield* launch(home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);

        yield* promise(() => window.page.getByRole("button", { name: "Open a tab" }).click());
        yield* promise(() => window.page.getByRole("menuitem", { name: tree }).waitFor());
        expect(yield* texts(window.page.getByRole("menuitem"))).toStrictEqual([tree]);
        yield* promise(() => window.page.getByRole("menuitem", { name: tree }).click());
        yield* settled(treeShown(window), (shown) => shown.length > 0);
        expect(yield* treeShown(window)).toStrictEqual([["demo", s1, s2]]);
        const nav = window.page.locator('nav[aria-label="Sessions"]');
        expect(yield* promise(() => nav.innerText())).not.toContain(s0);

        const { session: child } = (yield* script("pico/sessions/spawn", {
          prompt: "help",
          cwd: home.dir,
          session: s1,
        })) as { readonly session: string };
        expect(yield* opened(script, demo, child)).toMatchObject({ _tag: "Opened" });
        yield* created(script, s3, project);
        yield* opened(script, demo, s3);
        yield* promise(() => nav.getByRole("button", { name: s3 }).waitFor({ timeout: 2_000 }));
        yield* Effect.sleep("2 seconds");
        expect(yield* treeShown(window)).toStrictEqual([["demo", s1, s2, s3]]);
        expect(yield* promise(() => nav.innerText())).not.toContain(child);

        const { id: retired } = (yield* script("pico/workspaces/create", {
          name: "retired",
          projects: [`${home.dir}/retired`],
        })) as { readonly id: string };
        yield* created(script, s4, home.dir);
        yield* opened(script, retired, s4);
        yield* settled(treeShown(window), (groups) => groups.length === 2);
        yield* script("pico/workspaces/patch", { id: retired, archived: true });
        yield* settled(treeShown(window), (groups) => groups.length === 1);
        expect(yield* treeShown(window)).toStrictEqual([["demo", s1, s2, s3]]);

        yield* clickSession(window, s1);
        yield* settled(panels(window), (layout) => layout.length === 2);
        expect(yield* panels(window)).toStrictEqual([[`${tree} *`], [`${conversation} *`]]);
        yield* clickSession(window, s1);
        yield* clickSession(window, s2);
        yield* settled(panels(window), (layout) => layout[1]?.length === 2);
        expect(yield* panels(window)).toStrictEqual([
          [`${tree} *`],
          [conversation, `${conversation} *`],
        ]);
        yield* clickSession(window, s1);
        yield* settled(panels(window), (layout) => layout[1]?.[0] === `${conversation} *`);
        expect(yield* panels(window)).toStrictEqual([
          [`${tree} *`],
          [`${conversation} *`, conversation],
        ]);

        yield* shownWithin(window, s1, replyTo("first"), 5_000);
        const field = conversationOf(window, s1).getByRole("textbox", { name: "Message" });
        yield* promise(() => field.fill("hello"));
        yield* promise(() => field.press("Enter"));
        yield* shownWithin(window, s1, replyTo("hello"), 5_000);
        expect(yield* promise(() => field.inputValue())).toBe("");
        // The rows between are the child's report and the reply to it.
        const shown = yield* rowsShown(window, s1);
        expect([...shown.slice(0, 2), ...shown.slice(-2)]).toStrictEqual([
          { type: user, text: "User first" },
          { type: assistant, text: `Agent ${replyTo("first")}` },
          { type: user, text: "User hello" },
          { type: assistant, text: `Agent ${replyTo("hello")}` },
        ]);

        yield* send(script, s1, "from script");
        yield* shownWithin(window, s1, replyTo("from script"), 5_000);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "folds the thinking and tool call of a turn into one row that says how long the work took, shows its steps when clicked and a step's input and result when that is clicked, and collapses each again",
    () =>
      Effect.gen(function* () {
        const { home, script } = yield* demoHome();
        const window = yield* launch(home.home, yield* tempDir);
        yield* openS1(window);

        yield* send(script, s1, "tool: echo folded");
        yield* shownWithin(window, s1, toolDone, 10_000);
        yield* runsEnded(script, s1, 2);
        const fold = rowsOf(window, s1).nth(3);
        yield* promise(() => fold.getByText(/^Worked for \d+s$/u).waitFor());
        const rows = yield* rowsShown(window, s1);
        expect(rows.slice(2).map(({ type }) => type)).toStrictEqual([user, steps, assistant]);
        expect(rows[3]?.text).toMatch(/^Worked for \d+s$/u);
        expect(rows.map(({ text }) => text).join("\n")).not.toContain("bash");

        yield* promise(() => fold.getByRole("button", { name: /^Worked for/u }).click());
        yield* promise(() => fold.getByRole("button", { name: "bash" }).waitFor());
        expect(yield* texts(fold.locator("ol > li"))).toStrictEqual(["Thinking", "bash"]);

        yield* promise(() => fold.getByRole("button", { name: "bash" }).click());
        const input = fold.getByLabel("Input");
        yield* promise(() => input.waitFor());
        expect(yield* promise(() => input.innerText())).toBe('{\n  "command": "echo folded"\n}');
        expect(yield* promise(() => fold.getByLabel("Result").innerText())).toContain("folded");

        yield* promise(() => fold.getByRole("button", { name: "bash" }).click());
        yield* promise(() => input.waitFor({ state: "detached" }));
        yield* promise(() => fold.getByRole("button", { name: /^Worked for/u }).click());
        yield* promise(() =>
          fold.getByRole("button", { name: "bash" }).waitFor({ state: "detached" }),
        );
        expect(yield* rowsShown(window, s1)).toStrictEqual(rows);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "shows an entry that no plugin draws as one line with its kind and data, merges notes by acme/notes-ui into one row it draws, skips the rows hook handlers of acme/squatter-ui and acme/broken-ui with a warning each, and shows the notes as lines once acme/notes-ui is off",
    () =>
      Effect.gen(function* () {
        const toml = [
          enabled("@acme/notes-ui", true),
          enabled("@acme/squatter-ui", true),
          enabled("@acme/broken-ui", true),
        ].join("");
        const { home, daemon, script } = yield* demoHome(toml);
        const window = yield* launch(home.home, yield* tempDir);
        const messages = yield* consoleOf(window);
        yield* openS1(window);
        yield* runsEnded(script, s1, 1);
        const before = yield* rowsShown(window, s1);

        yield* written(script, s1, "rewind", { input: 3 });
        yield* written(script, s1, "acme-note", { text: "a" });
        yield* written(script, s1, "acme-note", { text: "b" });
        yield* shownWithin(window, s1, "2 notes: a, b", 5_000);
        expect(yield* rowsShown(window, s1)).toStrictEqual([
          ...before,
          { type: entryRow, text: 'rewind: {"input":3}' },
          { type: "acme/notes-ui/notes", text: "2 notes: a, b" },
        ]);
        const text = (yield* rowsShown(window, s1)).map((row) => row.text).join("\n");
        expect(text).not.toContain("not from the user");
        expect(text).not.toContain("the notes index is gone");
        const warnings = (plugin: string) =>
          messages.filter((message) =>
            message.includes(`the pico/conversation-ui/rows handler of ${plugin} failed`),
          );
        expect(warnings("acme/squatter-ui")).toStrictEqual([
          expect.stringContaining(
            "it added a row of type pico/conversation-ui/user, which is outside acme/squatter-ui/",
          ),
        ]);
        expect(warnings("acme/broken-ui")).toStrictEqual([
          expect.stringContaining("it threw Error: the notes index is gone"),
        ]);

        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        const file = `${home.home}/user/pico.toml`;
        yield* writeFile(
          file,
          (yield* readFile(file)).replace(
            enabled("@acme/notes-ui", true),
            enabled("@acme/notes-ui", false),
          ),
        );
        yield* startDaemon(home);
        yield* settled(statusOf(window), (status) => status === "Connected");
        yield* shownWithin(window, s1, 'acme-note: {"text":"b"}', 10_000);
        expect(yield* rowsShown(window, s1)).toStrictEqual([
          ...before,
          { type: entryRow, text: 'rewind: {"input":3}' },
          { type: entryRow, text: 'acme-note: {"text":"a"}' },
          { type: entryRow, text: 'acme-note: {"text":"b"}' },
        ]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "draws the notes of an open conversation by acme/notes-ui once it is turned on and pico restarts, with no error while the tab still has the Features it opened with",
    () =>
      Effect.gen(function* () {
        const { home, daemon, script } = yield* demoHome(enabled("@acme/notes-ui", false));
        const window = yield* launch(home.home, yield* tempDir);
        const messages = yield* consoleOf(window);
        yield* openS1(window);
        yield* runsEnded(script, s1, 1);
        const before = yield* rowsShown(window, s1);
        yield* written(script, s1, "acme-note", { text: "a" });
        yield* written(script, s1, "acme-note", { text: "b" });
        yield* shownWithin(window, s1, 'acme-note: {"text":"b"}', 5_000);

        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        const file = `${home.home}/user/pico.toml`;
        yield* writeFile(
          file,
          (yield* readFile(file)).replace(
            enabled("@acme/notes-ui", false),
            enabled("@acme/notes-ui", true),
          ),
        );
        yield* startDaemon(home);
        yield* settled(statusOf(window), (status) => status === "Connected");
        yield* shownWithin(window, s1, "2 notes: a, b", 10_000);
        expect(yield* rowsShown(window, s1)).toStrictEqual([
          ...before,
          { type: "acme/notes-ui/notes", text: "2 notes: a, b" },
        ]);
        expect(messages.filter((message) => message.includes("nothing provides"))).toStrictEqual(
          [],
        );
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "shows the conversation inside the replacement acme/fancy-chat-ui gives it and the user's messages as acme/bubbles-ui replaces them, leaves out the conversation acme/thief-ui provides outside its name, and says so in the + menu",
    () =>
      Effect.gen(function* () {
        const toml = [
          enabled("@acme/fancy-chat-ui", true),
          enabled("@acme/bubbles-ui", true),
          enabled("@acme/thief-ui", true),
        ].join("");
        const { home, script } = yield* demoHome(toml);
        const window = yield* launch(home.home, yield* tempDir);
        expect(yield* menuNotices(window)).toStrictEqual([
          "acme/thief-ui provides pico/conversation-ui/conversation, which is outside acme/thief-ui/, so the window leaves it out; to replace another plugin's Feature, name it in replaces",
          "acme/bubbles-ui replaces pico/conversation-ui/user/row-view",
          "acme/fancy-chat-ui replaces pico/conversation-ui/conversation",
        ]);
        yield* openS1(window);
        const tab = window.page.locator(".pico-tab", { has: conversationOf(window, s1) });
        expect(yield* promise(() => tab.innerText())).toMatch(/^Fancy chat\n/u);
        expect(yield* promise(() => window.page.getByText("Stolen conversation").count())).toBe(0);

        const field = conversationOf(window, s1).getByRole("textbox", { name: "Message" });
        yield* promise(() => field.fill("hello"));
        yield* promise(() => field.press("Enter"));
        yield* shownWithin(window, s1, replyTo("hello"), 5_000);
        yield* send(script, s1, "tool: echo folded");
        yield* shownWithin(window, s1, toolDone, 10_000);
        yield* runsEnded(script, s1, 3);
        const fold = rowsOf(window, s1).nth(5);
        yield* promise(() => fold.getByText(/^Worked for \d+s$/u).waitFor());
        expect(yield* rowsShown(window, s1)).toStrictEqual([
          { type: user, text: "first" },
          { type: assistant, text: `Agent ${replyTo("first")}` },
          { type: user, text: "hello" },
          { type: assistant, text: `Agent ${replyTo("hello")}` },
          { type: user, text: "tool: echo folded" },
          { type: steps, text: expect.stringMatching(/^Worked for \d+s$/u) },
          { type: assistant, text: `Agent ${toolDone}` },
        ]);
        expect(
          yield* promise(() => rowsOf(window, s1).locator('[aria-label="Bubble"]').count()),
        ).toBe(3);

        yield* promise(() => fold.getByRole("button", { name: /^Worked for/u }).click());
        yield* promise(() => fold.getByRole("button", { name: "bash" }).waitFor());
        expect(yield* texts(fold.locator("ol > li"))).toStrictEqual(["Thinking", "bash"]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "shows pico/conversation-ui's own conversation while acme/fancy-chat-ui and acme/rival-chat-ui both replace it, and names both in the + menu",
    () =>
      Effect.gen(function* () {
        const toml = [
          enabled("@acme/fancy-chat-ui", true),
          enabled("@acme/rival-chat-ui", true),
        ].join("");
        const { home } = yield* demoHome(toml);
        const window = yield* launch(home.home, yield* tempDir);
        expect(yield* menuNotices(window)).toStrictEqual([
          "acme/fancy-chat-ui and acme/rival-chat-ui each replace pico/conversation-ui/conversation, so the window uses the one of pico/conversation-ui; turn off all but one of them in pico.toml",
        ]);
        yield* openS1(window);
        const tab = window.page.locator(".pico-tab", { has: conversationOf(window, s1) });
        expect(yield* promise(() => tab.locator("header").count())).toBe(0);
        expect((yield* rowsShown(window, s1)).slice(0, 1)).toStrictEqual([
          { type: user, text: "User first" },
        ]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "shows in the + menu why a plugin whose ui module is not a UiPlugin of its own shows nothing, and the tree and the conversation still work",
    () =>
      Effect.gen(function* () {
        const toml = [enabled("@acme/bad-ui", true), enabled("@acme/liar-ui", true)].join("");
        const { home } = yield* demoHome(toml);
        const window = yield* launch(home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* promise(() => window.page.getByRole("button", { name: "Open a tab" }).click());
        yield* promise(() => window.page.getByRole("menuitem", { name: tree }).waitFor());
        expect((yield* texts(window.page.locator(".pico-menu-problem"))).toSorted()).toStrictEqual([
          "the ui module of acme/bad-ui does not provide a default export made by UiPlugin.define",
          "the ui module of acme/liar-ui declares its plugin as acme/other-ui, but acme/liar-ui registered it",
        ]);
        yield* promise(() => window.page.keyboard.press("Escape"));
        yield* openS1(window);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "brings back the tree and both conversations after a relaunch, and shows each message once and keeps an unsent draft in the same field while pico stops and starts again",
    () =>
      Effect.gen(function* () {
        const { home, daemon } = yield* demoHome();
        const userData = yield* tempDir;
        const first = yield* launch(home.home, userData);
        yield* openS1(first);
        yield* clickSession(first, s2);
        yield* settled(panels(first), (layout) => layout[1]?.length === 2);
        yield* clickSession(first, s1);
        yield* settled(panels(first), (layout) => layout[1]?.[0] === `${conversation} *`);
        yield* quit(first);

        const window = yield* launch(home.home, userData);
        yield* settled(panels(window), (layout) => layout.length === 2);
        expect(yield* panels(window)).toStrictEqual([
          [`${tree} *`],
          [`${conversation} *`, conversation],
        ]);
        yield* shownWithin(window, s1, replyTo("first"), 5_000);
        const held = yield* rowsShown(window, s1);
        const field = conversationOf(window, s1).getByRole("textbox", { name: "Message" });
        yield* promise(() => field.fill("half a thought"));
        yield* promise(() =>
          field.evaluate((element) => {
            element.dataset["before"] = "restart";
          }),
        );

        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        expect(yield* rowsShown(window, s1)).toStrictEqual(held);

        yield* startDaemon(home);
        yield* settled(statusOf(window), (status) => status === "Connected");
        const again = yield* scriptOn(home.home);
        yield* send(again, s1, "after restart");
        yield* shownWithin(window, s1, replyTo("after restart"), 5_000);
        expect(
          yield* promise(() =>
            field.evaluate((element: HTMLTextAreaElement) => [
              element.dataset["before"],
              element.value,
            ]),
          ),
        ).toStrictEqual(["restart", "half a thought"]);
        const rows = yield* rowsShown(window, s1);
        expect(rows.filter(({ text }) => text === "User after restart")).toHaveLength(1);
        expect(rows.filter(({ text }) => text === "User first")).toHaveLength(1);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "opens a clicked session in a tab that says no plugin provides the conversation while pico/conversation-ui is off, though acme/thief-ui provides it outside its name, and the tree still works",
    () =>
      Effect.gen(function* () {
        const { home, daemon } = yield* demoHome(
          [enabled("@usepico/conversation-ui", false), enabled("@acme/thief-ui", true)].join(""),
        );
        expect(daemon.report).toMatch(
          /^@usepico\/conversation-ui .* off +disabled in pico\.toml$/mu,
        );
        const window = yield* launch(home.home, yield* tempDir);
        expect(yield* menuNotices(window)).toStrictEqual([
          `acme/thief-ui provides ${conversation}, which is outside acme/thief-ui/, so the window leaves it out; to replace another plugin's Feature, name it in replaces`,
        ]);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, tree);
        yield* settled(treeShown(window), (shown) => shown.length > 0);
        expect(yield* treeShown(window)).toStrictEqual([["demo", s1, s2]]);
        yield* clickSession(window, s1);
        yield* settled(panels(window), (layout) => layout.length === 2);
        expect(yield* panels(window)).toStrictEqual([[`${tree} *`], [`${conversation} *`]]);
        yield* promise(() =>
          window.page.getByText(`no plugin provides ${conversation}`).waitFor({ timeout: 5_000 }),
        );
        expect(yield* promise(() => window.page.getByText("Stolen conversation").count())).toBe(0);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "shows the component acme/read-only-ui replaces the composer with, given the conversation's session, in place of the message field and under the same rows, and says so in the + menu",
    () =>
      Effect.gen(function* () {
        const { home } = yield* demoHome(enabled("@acme/read-only-ui", true));
        const window = yield* launch(home.home, yield* tempDir);
        expect(yield* menuNotices(window)).toStrictEqual([
          "acme/read-only-ui replaces pico/composer-ui/composer",
        ]);
        yield* openS1(window);
        const shown = conversationOf(window, s1);
        expect(yield* promise(() => shown.getByRole("textbox").count())).toBe(0);
        const note = shown.getByText(`Session ${s1} is read-only`);
        expect(yield* promise(() => note.count())).toBe(1);
        expect(yield* rowsShown(window, s1)).toStrictEqual(firstAnswered);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "shows a conversation's rows and one line that says the message field is not available while pico/composer-ui is off, and the tree still works",
    () =>
      Effect.gen(function* () {
        const { home, daemon } = yield* demoHome(enabled("@usepico/composer-ui", false));
        expect(daemon.report.split("\n")).toEqual(
          expect.arrayContaining([
            expect.stringMatching(/^@usepico\/composer-ui .* off +disabled in pico\.toml$/u),
            expect.stringMatching(/^@usepico\/conversation-ui +pico\/conversation-ui +on$/u),
          ]),
        );
        const window = yield* launch(home.home, yield* tempDir);
        yield* openS1(window);
        expect(yield* rowsShown(window, s1)).toStrictEqual(firstAnswered);
        const shown = conversationOf(window, s1);
        expect(
          yield* promise(() => shown.getByText("The message field is not available").count()),
        ).toBe(1);
        expect(yield* promise(() => shown.getByRole("textbox").count())).toBe(0);
        yield* clickSession(window, s2);
        yield* settled(panels(window), (layout) => layout[1]?.length === 2);
        yield* promise(() => conversationOf(window, s2).waitFor());
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "turns pico/workspaces-ui and pico/conversation-ui off once pico/ui is turned off and pico restarts, and leaves pico/sessions, the agent and its replies working",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        const replied = (script: Script, text: string) =>
          settled(
            Effect.map(script("pico/transcript/read", { session: s1, limit: 1000 }), (read) =>
              JSON.stringify(read).includes(replyTo(text)),
            ),
            (done) => done,
          );
        const first = yield* startDaemon(home);
        expect(first.report.split("\n")).toEqual(
          expect.arrayContaining([
            expect.stringMatching(/^@usepico\/ui +pico\/ui +on$/u),
            expect.stringMatching(/^@usepico\/workspaces-ui +pico\/workspaces-ui +on$/u),
            expect.stringMatching(/^@usepico\/conversation-ui +pico\/conversation-ui +on$/u),
            expect.stringMatching(/^@usepico\/composer-ui +pico\/composer-ui +on$/u),
          ]),
        );
        yield* first.stop;
        const file = `${home.home}/user/pico.toml`;
        yield* writeFile(file, `${yield* readFile(file)}${enabled("@usepico/ui", false)}`);

        const daemon = yield* startDaemon(home);
        expect(daemon.report.split("\n")).toEqual(
          expect.arrayContaining([
            expect.stringMatching(/^@usepico\/ui .* off +disabled in pico\.toml$/u),
            expect.stringMatching(/^@usepico\/workspaces-ui .* off .*pico\/ui/u),
            expect.stringMatching(/^@usepico\/conversation-ui .* off .*pico\/ui/u),
            expect.stringMatching(/^@usepico\/composer-ui .* off .*pico\/ui/u),
            expect.stringMatching(/^@usepico\/sessions +pico\/sessions +on$/u),
            expect.stringMatching(/^@usepico\/workspaces +pico\/workspaces +on$/u),
            expect.stringMatching(/^@usepico\/loop +pico\/loop +on$/u),
            expect.stringMatching(/^@usepico\/transcript +pico\/transcript +on$/u),
          ]),
        );
        const script = yield* scriptOn(home.home);
        yield* created(script, s1, home.dir);
        yield* send(script, s1, "ui is off");
        yield* replied(script, "ui is off");
      }).pipe(Effect.scoped),
    180_000,
  );
});
