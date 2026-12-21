import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp, quit, type Window } from "../test/electron.ts";
import { openFromMenu, panels, promise, settled, texts } from "../test/layout-window.ts";
import { readFile, writeFile } from "../test/daemon.ts";
import { FirstParty, picoHomeWith, replyTo, scriptOn, startDaemon } from "../test/pico.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const s0 = "01KDVDNA006WS0A7AS7VS1T4S0";
const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const s2 = "01KDVDNA006WS0A7AS7VS1T4S2";
const s3 = "01KDVDNA006WS0A7AS7VS1T4S3";
const s4 = "01KDVDNA006WS0A7AS7VS1T4S4";
const tree = "pico/sessions/tree";
const chat = "pico/sessions/chat";

let inputs = 0;
const inputId = () => `01KDVDNAZ9GMVY4WD7SY5WX${String(++inputs).padStart(3, "0")}`;

type Script = Effect.Success<ReturnType<typeof scriptOn>>;

const created = (script: Script, id: string, cwd: string) =>
  script("pico/loop/create", { id, cwd, model });

const opened = (script: Script, workspace: string, session: string) =>
  script("pico/workspaces/open", { workspace, session });

const send = (script: Script, session: string, text: string) =>
  script("pico/loop/send", { session, id: inputId(), text });

// The seq of each entry of the session, as pico/transcript/read answers them.
const seqsRead = (script: Script, session: string) =>
  Effect.map(script("pico/transcript/read", { session, limit: 1000 }), (read) =>
    (read as { readonly entries: ReadonlyArray<{ readonly seq: number }> }).entries.map(
      ({ seq }) => seq,
    ),
  );

const launch = (home: string, userData: string) =>
  Effect.gen(function* () {
    return yield* openApp(yield* BuiltApp, {
      userData,
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
  });

type Outline = ReadonlyArray<string | Outline>;

// Each group of the tree as its heading and its sessions' ids, a session followed by any list
// nested in its item.
const treeShown = ({ page }: Window) =>
  promise((): Promise<Outline> =>
    page.locator('nav[aria-label="Sessions"]').evaluate((nav) => {
      const items = (list: Element | null): Outline =>
        list === null
          ? []
          : [...list.children].flatMap((item) => {
              const id = item.querySelector(":scope > button > code")?.textContent ?? "";
              const nested = item.querySelector(":scope > ul");
              return nested === null ? [id] : [id, items(nested)];
            });
      return [...nav.querySelectorAll(":scope > section")].map((group) => [
        group.querySelector("h2")?.textContent ?? "",
        ...items(group.querySelector(":scope > ul")),
      ]);
    }),
  );

const chatOf = ({ page }: Window, session: string) =>
  page.locator(`section[aria-label="Session ${session}"]`);

// Each row of the session's chat as its seq and the texts of its parts.
const rowsShown = (window: Window, session: string) =>
  promise(() =>
    chatOf(window, session)
      .locator("ol > li")
      .evaluateAll((rows) =>
        rows.map((row) => ({
          seq: Number(row.getAttribute("data-seq")),
          text: [...row.children].map((part) => part.textContent).join(" | "),
        })),
      ),
  );

const clickSession = ({ page }: Window, session: string) =>
  promise(() =>
    page.locator('nav[aria-label="Sessions"]').getByRole("button", { name: session }).click(),
  );

const shownWithin = (window: Window, session: string, text: string, timeout: number) =>
  promise(() =>
    chatOf(window, session)
      .locator("ol > li")
      .filter({ hasText: text })
      .first()
      .waitFor({ timeout }),
  );

// Waits until the chat shows exactly the entries pico/transcript/read answers, each once in seq
// order; a run may still be writing entries.
const showsTranscript = (window: Window, script: Script, session: string) =>
  settled(
    Effect.all([
      Effect.map(rowsShown(window, session), (rows) => rows.map(({ seq }) => seq)),
      seqsRead(script, session),
    ]),
    ([shown, read]) => JSON.stringify(shown) === JSON.stringify(read),
  );

const statusOf = ({ page }: Window) =>
  promise(() => page.locator("#root").getByRole("status").innerText());

// A workspace demo holding s1 and then s2, s1 with one message the model answered, and s0 in no
// workspace.
const demoHome = Effect.gen(function* () {
  const home = yield* picoHomeWith();
  const daemon = yield* startDaemon(home);
  const script = yield* scriptOn(home.home);
  const project = `${home.dir}/demo`;
  const { id: demo } = (yield* script("pico/workspaces/create", {
    name: "demo",
    projects: [project],
  })) as {
    readonly id: string;
  };
  for (const session of [s1, s2]) {
    yield* created(script, session, project);
    yield* opened(script, demo, session);
  }
  yield* created(script, s0, home.dir);
  yield* send(script, s1, "first");
  return { home, daemon, script, demo, project };
});

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("pico/sessions in the desktop window", (it) => {
  it.effect(
    "offers the session tree in the + menu and keeps it live, opens a clicked session's chat beside it or focuses the one open, and shows a sent message, the model's reply and a script's message without a reload",
    () =>
      Effect.gen(function* () {
        const { home, script, demo, project } = yield* demoHome;
        const window = yield* launch(home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);

        yield* promise(() => window.page.getByRole("button", { name: "Open a tab" }).click());
        const menu = yield* texts(window.page.getByRole("menuitem"));
        expect(menu).toContain(tree);
        expect(menu).not.toContain(chat);
        yield* promise(() => window.page.getByRole("menuitem", { name: tree }).click());
        yield* settled(treeShown(window), (shown) => shown.length > 0);
        expect(yield* treeShown(window)).toStrictEqual([["demo", s1, s2]]);
        const nav = window.page.locator('nav[aria-label="Sessions"]');
        const navText = yield* promise(() => nav.innerText());
        expect(navText).not.toContain(s0);
        expect(navText).not.toContain("Other sessions");

        const { session: child } = (yield* script("pico/sessions/spawn", {
          prompt: "help",
          cwd: home.dir,
          session: s1,
        })) as { readonly session: string };
        expect(yield* opened(script, demo, child)).toMatchObject({ _tag: "Opened" });
        yield* created(script, s3, project);
        yield* opened(script, demo, s3);
        yield* promise(() => nav.getByRole("button", { name: s3 }).waitFor({ timeout: 2_000 }));
        expect(yield* treeShown(window)).toStrictEqual([["demo", s1, s2, s3]]);
        expect(yield* promise(() => nav.innerText())).not.toContain(child);

        const { id: retired } = (yield* script("pico/workspaces/create", {
          name: "retired",
          projects: [`${home.dir}/retired`],
        })) as { readonly id: string };
        yield* created(script, s4, home.dir);
        yield* opened(script, retired, s4);
        yield* settled(treeShown(window), (groups) => groups.length === 2);
        expect(yield* treeShown(window)).toStrictEqual([
          ["demo", s1, s2, s3],
          ["retired", s4],
        ]);
        yield* script("pico/workspaces/patch", { id: retired, archived: true });
        yield* settled(treeShown(window), (groups) => groups.length === 1);
        expect(yield* treeShown(window)).toStrictEqual([["demo", s1, s2, s3]]);

        yield* clickSession(window, s1);
        yield* settled(panels(window), (layout) => layout.length === 2);
        expect(yield* panels(window)).toStrictEqual([[`${tree} *`], [`${chat} *`]]);
        yield* clickSession(window, s1);
        yield* clickSession(window, s2);
        yield* settled(panels(window), (layout) => layout[1]?.length === 2);
        expect(yield* panels(window)).toStrictEqual([[`${tree} *`], [chat, `${chat} *`]]);
        yield* clickSession(window, s1);
        yield* settled(panels(window), (layout) => layout[1]?.[0] === `${chat} *`);
        expect(yield* panels(window)).toStrictEqual([[`${tree} *`], [`${chat} *`, chat]]);

        yield* shownWithin(window, s1, replyTo("first"), 5_000);
        yield* showsTranscript(window, script, s1);

        const field = chatOf(window, s1).getByRole("textbox", { name: "Message" });
        yield* promise(() => field.fill("hello"));
        yield* promise(() => chatOf(window, s1).getByRole("button", { name: "Send" }).click());
        yield* shownWithin(window, s1, replyTo("hello"), 5_000);
        expect(yield* promise(() => field.inputValue())).toBe("");
        const texts1 = (yield* rowsShown(window, s1)).map(({ text }) => text);
        expect(texts1.indexOf("User | hello")).toBeGreaterThan(-1);
        expect(texts1.indexOf(`Agent | ${replyTo("hello")}`)).toBeGreaterThan(
          texts1.indexOf("User | hello"),
        );

        yield* send(script, s1, "from script");
        yield* shownWithin(window, s1, "from script", 2_000);
        yield* shownWithin(window, s1, replyTo("from script"), 5_000);
        yield* showsTranscript(window, script, s1);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "brings back the tree and both chats after a relaunch, and keeps the chat with each entry once while pico stops and starts again",
    () =>
      Effect.gen(function* () {
        const { home, daemon, script } = yield* demoHome;
        const userData = yield* tempDir;
        const first = yield* launch(home.home, userData);
        yield* settled(panels(first), (shown) => shown.length === 1);
        yield* openFromMenu(first, 0, tree);
        yield* clickSession(first, s1);
        yield* settled(panels(first), (layout) => layout.length === 2);
        yield* clickSession(first, s2);
        yield* settled(panels(first), (layout) => layout[1]?.length === 2);
        yield* clickSession(first, s1);
        yield* settled(panels(first), (layout) => layout[1]?.[0] === `${chat} *`);
        yield* shownWithin(first, s1, replyTo("first"), 5_000);
        yield* quit(first);

        const window = yield* launch(home.home, userData);
        yield* settled(panels(window), (layout) => layout.length === 2);
        expect(yield* panels(window)).toStrictEqual([[`${tree} *`], [`${chat} *`, chat]]);
        yield* shownWithin(window, s1, replyTo("first"), 5_000);
        const [held] = yield* showsTranscript(window, script, s1);
        yield* clickSession(window, s2);
        yield* settled(panels(window), (layout) => layout[1]?.[1] === `${chat} *`);
        yield* promise(() =>
          chatOf(window, s2).getByRole("textbox", { name: "Message" }).waitFor(),
        );
        yield* clickSession(window, s1);
        yield* settled(panels(window), (layout) => layout[1]?.[0] === `${chat} *`);

        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        expect((yield* rowsShown(window, s1)).map(({ seq }) => seq)).toStrictEqual(held);

        yield* startDaemon(home);
        yield* settled(statusOf(window), (status) => status === "Connected");
        const again = yield* scriptOn(home.home);
        yield* send(again, s1, "after restart");
        yield* shownWithin(window, s1, "after restart", 5_000);
        yield* shownWithin(window, s1, replyTo("after restart"), 5_000);
        yield* showsTranscript(window, again, s1);
        const rows = yield* rowsShown(window, s1);
        expect(rows.filter(({ text }) => text === "User | after restart")).toHaveLength(1);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "leaves pico/sessions, the agent and its replies working after pico/ui is disabled and the daemon restarts",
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
          expect.arrayContaining([expect.stringMatching(/^@usepico\/ui +pico\/ui +on$/u)]),
        );
        const script = yield* scriptOn(home.home);
        yield* created(script, s1, home.dir);
        yield* send(script, s1, "ping");
        yield* replied(script, "ping");
        yield* first.stop;

        const toml = `${home.home}/user/pico.toml`;
        yield* writeFile(
          toml,
          `${yield* readFile(toml)}[plugins."@usepico/ui"]\nenabled = false\n`,
        );
        const second = yield* startDaemon(home);
        expect(second.report.split("\n")).toEqual(
          expect.arrayContaining([
            expect.stringMatching(/^@usepico\/ui .* off +disabled in pico\.toml$/u),
            expect.stringMatching(/^@usepico\/sessions +pico\/sessions +on$/u),
          ]),
        );
        const again = yield* scriptOn(home.home);
        yield* send(again, s1, "ui is off");
        yield* replied(again, "ui is off");
      }).pipe(Effect.scoped),
    180_000,
  );
});
