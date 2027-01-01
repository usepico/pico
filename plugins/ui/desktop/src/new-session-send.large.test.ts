import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { drawn, quarters } from "@usepico/images/testing";
import { tempDir } from "@usepico/kernel/testing";
import { attach, kept } from "../test/drafts.ts";
import { BuiltApp, quit } from "../test/electron.ts";
import {
  click,
  fieldValue,
  launch,
  panels,
  promise,
  settled,
  statusOf,
  texts,
} from "../test/layout-window.ts";
import {
  betweenPico,
  chooseModel,
  chooseWorkspace,
  focusedName,
  newPage,
  pressNew,
  rowsOf,
  send,
  sessionsOf,
  shownDraft,
  showsDraft,
  showSidebarTree,
  started,
  tabTitles,
  twoWorkspaces,
  typeMessage,
  unsentLines,
} from "../test/new-session.ts";
import { FirstParty, replyTo, startDaemon } from "../test/pico.ts";

const nothing = { drafts: [], images: [] };

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the first message of a new session in the desktop window", (it) => {
  it.effect(
    "makes the session in the same tab, with the chosen workspace and model and its image, once a model is chosen, which the next new session starts with",
    () =>
      Effect.gen(function* () {
        const { home } = yield* twoWorkspaces;
        const window = yield* launch(home.home, yield* tempDir);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        const page = newPage(window);
        yield* typeMessage(window, "hello");
        expect(yield* promise(() => page.send.isDisabled())).toBe(true);
        expect(
          yield* promise(() =>
            page.field.evaluate(
              (field) =>
                document.getElementById(field.getAttribute("aria-describedby") ?? "")?.innerText,
            ),
          ),
        ).toBe("Select a model to send the first message.");
        yield* promise(() => page.field.press("Enter"));
        expect(yield* fieldValue(page.field)).toBe("hello");
        yield* chooseModel(window, "sonnet-5");
        yield* chooseWorkspace(window, "site");
        yield* attach(window, "shelf.png", yield* drawn(quarters(640, 400)));
        const tabs = yield* tabTitles(window);
        yield* send(window);
        const conversation = started(window);
        yield* promise(() => conversation.getByText(replyTo("hello")).waitFor());
        yield* promise(() => conversation.getByText("hello", { exact: true }).waitFor());
        expect(yield* tabTitles(window)).toStrictEqual(tabs);
        yield* settled(rowsOf(window), ([, site]) => site?.[1] === "hello");
        expect(yield* rowsOf(window)).toStrictEqual([["demo"], ["site", "hello"]]);
        expect(yield* sessionsOf(home.home)).toStrictEqual(["site | claude-sonnet-5 | hello +1"]);
        yield* settled(kept(window), ({ drafts }) => drafts.length === 0);
        expect(yield* kept(window)).toStrictEqual(nothing);

        yield* pressNew(window);
        yield* settled(
          shownDraft(window),
          ([, model]) => model?.toString().includes("Sonnet 5") === true,
        );
        yield* promise(() =>
          page.section.getByRole("heading", { name: "What should we do in site?" }).waitFor(),
        );
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "leaves a New session, on its row and its tab, when it was only an image that pico cannot decode, which the next message then names",
    () =>
      Effect.gen(function* () {
        const { home } = yield* twoWorkspaces;
        const window = yield* launch(home.home, yield* tempDir);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* chooseModel(window, "fable");
        yield* attach(window, "torn.png", (yield* drawn(quarters(640, 400))).slice(0, 200));
        yield* settled(rowsOf(window), ([demo]) => demo?.[1] === "1 image Draft");
        yield* send(window);
        yield* promise(() =>
          started(window)
            .getByText("torn.png could not be attached: the image could not be decoded")
            .waitFor(),
        );
        yield* settled(rowsOf(window), ([demo]) => demo?.[1] === "New session");
        yield* settled(panels(window), ([tabs]) => tabs?.[0] === "New session *");
        yield* settled(kept(window), ({ drafts }) => drafts.length === 0);
        expect(yield* rowsOf(window)).toStrictEqual([["demo", "New session"], ["site"]]);
        expect(yield* promise(() => started(window).getByLabel("Unsent message").count())).toBe(0);
        expect(yield* sessionsOf(home.home)).toStrictEqual(["demo | claude-fable-5"]);

        yield* promise(async () => {
          await started(window).getByRole("textbox", { name: "Message" }).fill("hello");
          await started(window).getByRole("button", { name: "Send" }).click();
        });
        yield* settled(rowsOf(window), ([demo]) => demo?.[1] === "hello");
        yield* settled(panels(window), ([tabs]) => tabs?.[0] === "hello *");
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "stays with its page while pico is stopped, also after a restart, and Retry sends it once",
    () =>
      Effect.gen(function* () {
        const { home, daemon } = yield* twoWorkspaces;
        const userData = yield* tempDir;
        const window = yield* launch(home.home, userData);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* chooseModel(window, "fable");
        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        yield* typeMessage(window, "hello");
        yield* send(window);
        yield* settled(unsentLines(window), (lines) => lines.length === 2);
        const lines = yield* unsentLines(window);
        expect(lines[0]).toMatch(/^Sending failed: /u);
        expect(lines[1]).toBe("hello");
        yield* Effect.sleep("1 second");
        yield* quit(window);

        const next = yield* launch(home.home, userData);
        yield* settled(unsentLines(next), (all) => all.length === 2);
        yield* settled(rowsOf(next), ([demo]) => demo?.[1] === "hello Draft");
        expect(yield* unsentLines(next)).toStrictEqual(lines);
        yield* startDaemon(home);
        yield* settled(statusOf(next), (status) => status === "Connected");
        yield* click(newPage(next).unsent, "Retry");
        yield* promise(() => started(next).getByText(replyTo("hello")).waitFor());
        expect(yield* sessionsOf(home.home)).toStrictEqual(["demo | claude-fable-5 | hello +0"]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "makes one session with one input, whichever of its three calls the connection was lost after, and one row in the tree",
    () =>
      Effect.gen(function* () {
        const { home } = yield* twoWorkspaces;
        const window = yield* launch(home.home, yield* tempDir);
        const pico = yield* betweenPico(window);
        yield* showSidebarTree(window);
        const calls = ["pico/workspaces/open", "pico/loop/create", "pico/loop/send"];
        for (const [at, action] of calls.entries()) {
          yield* pressNew(window);
          yield* chooseModel(window, "fable");
          const text = `after ${action}`;
          yield* typeMessage(window, text);
          yield* pico.cutAfter(action);
          yield* send(window);
          const unsent = window.page.getByLabel("Unsent message");
          yield* promise(() => unsent.waitFor());
          expect((yield* texts(unsent.locator("p")))[1]).toBe(text);
          yield* settled(statusOf(window), (status) => status === "Connected");
          if (action !== "pico/loop/send") yield* click(unsent, "Retry");
          yield* promise(() => started(window).getByText(replyTo(text)).waitFor());
          // The tree keeps the order it drew while the pointer is over it, and the mark Unread goes
          // by itself a moment after the run ends.
          yield* promise(() => started(window).hover());
          const newestFirst = calls
            .slice(0, at + 1)
            .map((each) => `after ${each}`)
            .reverse();
          yield* settled(
            rowsOf(window),
            (groups) =>
              JSON.stringify(groups) === JSON.stringify([["demo", ...newestFirst], ["site"]]),
          );
        }
        expect(yield* sessionsOf(home.home)).toStrictEqual(
          calls.map((action) => `demo | claude-fable-5 | after ${action} +0`),
        );
        yield* settled(kept(window), ({ drafts }) => drafts.length === 0);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "is not sent by the Enter that opened its draft from the tree and stays down, but by the next press of it",
    () =>
      Effect.gen(function* () {
        const { home } = yield* twoWorkspaces;
        const window = yield* launch(home.home, yield* tempDir);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* chooseModel(window, "fable");
        yield* typeMessage(window, "Add a dark mode");
        yield* pressNew(window);
        yield* settled(shownDraft(window), ([text]) => text === "");

        const { keyboard } = window.page;
        // A second down without an up is what the browser sends for a key that stays down.
        const enterDown = promise(() => keyboard.down("Enter"));
        yield* promise(() =>
          window.page.getByRole("button", { name: "Add a dark mode Draft", exact: true }).focus(),
        );
        yield* enterDown;
        yield* settled(shownDraft(window), ([text]) => text === "Add a dark mode");
        yield* settled(focusedName(window), (name) => name === "Message");
        for (let nth = 0; nth < 10; nth += 1) yield* enterDown;
        yield* Effect.sleep("500 millis");
        expect(yield* sessionsOf(home.home)).toStrictEqual([]);
        expect(home.requests).toHaveLength(0);
        expect((yield* shownDraft(window))[0]).toBe("Add a dark mode");

        yield* promise(() => keyboard.up("Enter"));
        yield* promise(() => keyboard.press("Enter"));
        yield* promise(() => started(window).getByText(replyTo("Add a dark mode")).waitFor());
        expect(yield* sessionsOf(home.home)).toStrictEqual([
          "demo | claude-fable-5 | Add a dark mode +0",
        ]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "goes to the workspace pico has its session in, and says so, when the user chose another one before the window heard of the session",
    () =>
      Effect.gen(function* () {
        const { home } = yield* twoWorkspaces;
        const window = yield* launch(home.home, yield* tempDir);
        const pico = yield* betweenPico(window);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* chooseModel(window, "fable");
        yield* typeMessage(window, "hello");
        yield* pico.cutAfter("pico/loop/create");
        yield* pico.hold("pico/loop/create");
        yield* send(window);
        yield* settled(pico.waiting, (waiting) => waiting === 1);
        yield* Effect.andThen(pico.release, pico.hold("pico/workspaces/open"));
        yield* settled(pico.waiting, (waiting) => waiting === 1);
        expect((yield* unsentLines(window))[1]).toBe("hello");
        yield* chooseWorkspace(window, "site");
        yield* settled(pico.waiting, (waiting) => waiting === 2);
        yield* pico.release;
        const conversation = started(window);
        const unsent = conversation.getByLabel("Unsent message");
        yield* promise(() => unsent.waitFor());
        expect(yield* texts(unsent.locator("p"))).toStrictEqual([
          "Sending failed: pico already put this session in the workspace shown now. Retry sends it there.",
          "hello",
        ]);
        yield* settled(rowsOf(window), ([demo]) => demo?.[1] === "hello");
        expect(yield* rowsOf(window)).toStrictEqual([["demo", "hello"], ["site"]]);
        yield* click(unsent, "Retry");
        yield* promise(() => conversation.getByText(replyTo("hello")).waitFor());
        expect(yield* sessionsOf(home.home)).toStrictEqual(["demo | claude-fable-5 | hello +0"]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "says that its workspace was archived, and goes to another one the user then chooses",
    () =>
      Effect.gen(function* () {
        const { home, script, demo } = yield* twoWorkspaces;
        const window = yield* launch(home.home, yield* tempDir);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* chooseModel(window, "fable");
        yield* typeMessage(window, "hello");
        yield* script("pico/workspaces/patch", { id: demo, archived: true });
        yield* settled(
          rowsOf(window),
          (groups) => groups.length === 2 && groups[0]?.[0] === "site",
        );
        expect(yield* rowsOf(window)).toStrictEqual([
          ["site"],
          ["Archived or missing workspace", "hello Draft"],
        ]);
        yield* send(window);
        yield* settled(unsentLines(window), (lines) => lines.length === 2);
        expect(yield* unsentLines(window)).toStrictEqual([
          "Sending failed: this workspace is archived. Choose another one, then retry.",
          "hello",
        ]);
        yield* chooseWorkspace(window, "site");
        yield* click(newPage(window).unsent, "Retry");
        yield* promise(() => started(window).getByText(replyTo("hello")).waitFor());
        expect(yield* sessionsOf(home.home)).toStrictEqual(["site | claude-fable-5 | hello +0"]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "takes no letter from another new session typed into meanwhile, nor from its own page as it turns into the conversation",
    () =>
      Effect.gen(function* () {
        const { home } = yield* twoWorkspaces;
        const window = yield* launch(home.home, yield* tempDir);
        const pico = yield* betweenPico(window);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* chooseModel(window, "fable");
        yield* typeMessage(window, "first");
        yield* pico.hold("pico/loop/create");
        yield* promise(() => newPage(window).field.press("Enter"));
        yield* settled(pico.waiting, (count) => count === 1);
        yield* settled(rowsOf(window), ([demo]) => demo?.[1] === "first Sending");
        yield* pressNew(window);
        yield* settled(shownDraft(window), ([text]) => text === "");
        const { keyboard } = window.page;
        yield* promise(() => keyboard.type("the second", { delay: 10 }));
        yield* pico.release;
        yield* promise(() => keyboard.type(" keeps every letter", { delay: 30 }));
        yield* settled(rowsOf(window), ([demo]) => demo?.[2] === "first Unread");
        expect((yield* shownDraft(window))[0]).toBe("the second keeps every letter");
        expect((yield* rowsOf(window))[0]).toStrictEqual([
          "demo",
          "the second keeps every letter Draft",
          "first Unread",
        ]);

        yield* pico.hold("pico/loop/create");
        yield* promise(() => keyboard.press("Enter"));
        yield* settled(pico.waiting, (count) => count === 1);
        yield* promise(() => keyboard.type("typed ", { delay: 10 }));
        yield* pico.release;
        yield* promise(() => keyboard.type("as the page changes", { delay: 30 }));
        yield* promise(() =>
          started(window)
            .getByTestId("conversation-ui/user-bubble")
            .filter({ hasText: "the second keeps" })
            .waitFor(),
        );
        expect(yield* fieldValue(started(window).getByRole("textbox", { name: "Message" }))).toBe(
          "typed as the page changes",
        );
        expect(yield* sessionsOf(home.home)).toStrictEqual([
          "demo | claude-fable-5 | first +0",
          "demo | claude-fable-5 | the second keeps every letter +0",
        ]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "keeps every letter typed with no gap between the keys, into a new draft and into its field for as long as the page turns into the conversation",
    () =>
      Effect.gen(function* () {
        const { home } = yield* twoWorkspaces;
        const window = yield* launch(home.home, yield* tempDir);
        const pico = yield* betweenPico(window);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* chooseModel(window, "fable");
        const { field } = newPage(window);
        // Types bursts of keys, each in one task and slow enough for the window's fibers to give way within
        // it, until the page is the conversation or for one burst, and answers all it typed.
        const typeUntil = (until: "started" | "once") =>
          field.evaluate(async (element, when) => {
            const area = element as HTMLElement;
            area.focus();
            const now = performance.now.bind(performance);
            let slow = 0;
            performance.now = () => now() + (slow += 3);
            let typed = "";
            const burst = () => {
              for (const key of `why is the shelf crooked? ${typed.length} `) {
                document.execCommand("insertText", false, key);
                typed += key;
              }
            };
            const isStarted = () =>
              area.closest("section")?.getAttribute("aria-label")?.startsWith("Session ") === true;
            burst();
            while (when === "started" && !isStarted() && typed.length < 100_000) {
              await new Promise((resolve) => {
                const { port1, port2 } = new MessageChannel();
                port1.onmessage = resolve;
                port2.postMessage(null);
              });
              burst();
            }
            burst();
            performance.now = now;
            return typed;
          }, until);
        const first = yield* promise(() => typeUntil("once"));
        expect(yield* fieldValue(field)).toBe(first);
        yield* pico.hold("pico/loop/create");
        yield* promise(() => field.press("Enter"));
        yield* settled(pico.waiting, (count) => count === 1);
        const typing = yield* Effect.forkChild(promise(() => typeUntil("started")));
        yield* Effect.sleep("50 millis");
        yield* pico.release;
        const second = yield* Fiber.join(typing);
        const after = started(window).getByRole("textbox", { name: "Message" });
        expect(yield* fieldValue(after)).toBe(second);
        yield* promise(() =>
          started(window)
            .getByTestId("conversation-ui/row")
            .filter({ hasText: "Reply to" })
            .waitFor(),
        );
        expect(yield* fieldValue(after)).toBe(second);
        expect(yield* sessionsOf(home.home)).toStrictEqual([`demo | claude-fable-5 | ${first} +0`]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "leaves nothing in pico when the draft is discarded instead, whose text and image an Undo brings back",
    () =>
      Effect.gen(function* () {
        const { home } = yield* twoWorkspaces;
        const window = yield* launch(home.home, yield* tempDir);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* chooseModel(window, "fable");
        yield* typeMessage(window, "why?");
        yield* attach(window, "shelf.png", yield* drawn(quarters(640, 400)));
        yield* settled(kept(window), ({ images }) => images.length === 1);
        const before = yield* shownDraft(window);
        const pictures = promise(() =>
          Array.fromAsync(new Bun.Glob("**/*").scan(`${home.home}/data/@usepico/images`)),
        );
        yield* click(window.page.getByRole("navigation"), "Discard draft why?");
        yield* settled(rowsOf(window), ([demo]) => demo?.length === 1);
        expect(yield* pictures).toStrictEqual([]);
        yield* click(window.page.getByRole("navigation"), "Undo");
        yield* showsDraft(window, before);
        yield* settled(
          promise(() =>
            newPage(window).images.evaluate((image) => (image as HTMLImageElement).naturalWidth),
          ),
          (width) => width === 640,
        );
        yield* settled(kept(window), ({ images }) => images.length === 1);
        yield* send(window);
        yield* promise(() => started(window).getByText(replyTo("why?")).waitFor());
        expect(yield* sessionsOf(home.home)).toStrictEqual(["demo | claude-fable-5 | why? +1"]);
        expect((yield* pictures).length).toBeGreaterThan(0);
      }).pipe(Effect.scoped),
    180_000,
  );
});
