import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { drawn, quarters } from "@usepico/images/testing";
import { tempDir } from "@usepico/kernel/testing";
import {
  a,
  attach,
  b,
  close,
  conversation,
  inputsOf,
  kept,
  leaveOpen,
  open,
  project,
  run,
  seqsIn,
  showTree,
} from "../test/drafts.ts";
import { droppingProxy } from "../test/dropping-proxy.ts";
import { BuiltApp, quit, type Window } from "../test/electron.ts";
import {
  click,
  fieldValue,
  launch,
  pickSidebar,
  promise,
  settled,
  showsPanels,
  statusOf,
  tabIn,
  texts,
} from "../test/layout-window.ts";
import { FirstParty, scriptOn, startDaemon, updateUi } from "../test/pico.ts";

const never = "01KDVDNA006WS0A7AS7VS1T4S9";

const nothing = { drafts: [], images: [] };

const valueOf = (window: Window, session: string) =>
  fieldValue(conversation(window, session).field);

const type = (window: Window, session: string, text: string) =>
  Effect.andThen(
    open(window, session),
    promise(() => conversation(window, session).field.fill(text)),
  );

const widthOf = (window: Window, session: string) =>
  promise(() =>
    conversation(window, session).images.evaluateAll((images) =>
      images.map((image) => (image as HTMLImageElement).naturalWidth),
    ),
  );

// The process of a window ends as in a crash.
const kill = ({ app }: Window) =>
  promise(async () => {
    const ended = new Promise((resolve) => app.process().once("exit", resolve));
    app.process().kill("SIGKILL");
    await ended;
  });

// The user closes the window, which quits the app once it is gone.
const closeWindow = ({ app }: Window) =>
  promise(async () => {
    const ended = new Promise((resolve) => app.process().once("exit", resolve));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
    await ended;
  });

const reload = ({ app, page }: Window) =>
  promise(async () => {
    const loaded = page.waitForEvent("load");
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.webContents.reload(),
    );
    await loaded;
  });

const unsentIn = (window: Window, session: string) =>
  texts(conversation(window, session).unsent.locator("p"));

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("a draft that its window does not outlive", (it) => {
  it.effect(
    "is there with its image after a quit and after a kill, each session its own, is sent once, and then leaves nothing on the device",
    () =>
      Effect.gen(function* () {
        const { home } = yield* project();
        const userData = yield* tempDir;
        const png = yield* drawn(quarters(640, 400));
        for (const end of [quit, kill]) {
          const first = yield* launch(home.home, userData);
          if (end === quit) yield* showTree(first);
          yield* type(first, a, "hello");
          yield* attach(first, "shelf.png", png);
          yield* type(first, b, "later");
          yield* Effect.sleep("1 second");
          yield* end(first);

          const next = yield* launch(home.home, userData);
          yield* open(next, a);
          expect(yield* valueOf(next, a)).toBe("hello");
          yield* settled(widthOf(next, a), ([width]) => width === 640);
          expect(yield* kept(next)).toStrictEqual({ drafts: [a, b], images: [png.length] });
          yield* open(next, b);
          expect(yield* valueOf(next, b)).toBe("later");
          yield* promise(() => conversation(next, b).field.fill(""));
          yield* open(next, a);
          yield* click(conversation(next, a).section, "Send");
          yield* settled(kept(next), ({ drafts }) => drafts.length === 0);
          expect(yield* kept(next)).toStrictEqual(nothing);
          expect(yield* valueOf(next, a)).toBe("");
          yield* quit(next);
        }
        expect(yield* inputsOf(home.home, a)).toStrictEqual(["hello +1", "hello +1"]);
        const last = yield* launch(home.home, userData);
        yield* open(last, a);
        expect(yield* valueOf(last, a)).toBe("");
        expect(yield* widthOf(last, a)).toStrictEqual([]);
        expect(yield* unsentIn(last, a)).toStrictEqual([]);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "is whole when the window reloads right after the last key, also in the middle of a page of entries, which leaves the entries as they were, and while a 10 MB image is being stored, and what is typed as soon as the field shows goes on from it",
    () =>
      Effect.gen(function* () {
        const { home } = yield* project();
        const window = yield* launch(home.home, yield* tempDir);
        yield* showTree(window);
        yield* open(window, a);
        const { field } = conversation(window, a);
        const typed = "Why is the shelf in this photo crooked?";
        yield* promise(() => field.fill("hi"));
        yield* promise(() => field.press("Enter"));
        yield* promise(() => conversation(window, a).section.getByText("Reply to: hi").waitFor());
        yield* Effect.sleep("1 second");
        const seqs = yield* seqsIn(window);
        expect(seqs.length).toBeGreaterThan(1);
        for (let trial = 0; trial < 5; trial++) {
          if (trial % 2 === 0)
            yield* leaveOpen(window, "DELETE FROM device_entries WHERE seq % 2 = 0");
          // Keys with no time between them, whose last one the page still has to store as it goes.
          yield* promise(() =>
            field.evaluate((element, text) => {
              (element as HTMLElement).focus();
              for (let end = 1; end <= text.length; end++) {
                document.execCommand("selectAll");
                document.execCommand("insertText", false, text.slice(0, end));
              }
            }, `${trial} ${typed}`),
          );
          yield* reload(window);
          yield* promise(() => field.waitFor());
          expect(yield* valueOf(window, a)).toBe(`${trial} ${typed}`);
          expect(yield* seqsIn(window)).toStrictEqual(seqs);
        }

        const png = yield* drawn(quarters(640, 400));
        const large = new Uint8Array(10_000_000);
        large.set(png);
        yield* attach(window, "large.png", large);
        yield* reload(window);
        yield* promise(async () => {
          await field.waitFor();
          await field.press("End");
          await field.pressSequentially(" Tell me.", { delay: 20 });
        });
        expect(yield* valueOf(window, a)).toBe(`4 ${typed} Tell me.`);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "is whole when the app quits or its window closes right after the last key, and with an image that could not be stored before, though nothing changed since",
    () =>
      Effect.gen(function* () {
        const { home } = yield* project();
        const userData = yield* tempDir;
        const png = yield* drawn(quarters(640, 400));
        let window = yield* launch(home.home, userData);
        yield* showTree(window);
        yield* open(window, a);
        const typed = "Why is the shelf in this photo crooked?";
        for (const end of [quit, closeWindow, quit, closeWindow, quit, closeWindow]) {
          yield* promise(() => conversation(window, a).field.fill(""));
          yield* settled(kept(window), ({ drafts }) => drafts.length === 0);
          yield* promise(() => window.page.keyboard.type(typed));
          yield* end(window);
          window = yield* launch(home.home, userData);
          yield* promise(() => conversation(window, a).field.waitFor());
          expect(yield* valueOf(window, a)).toBe(typed);
        }

        for (let count = 1; count <= 3; count++) {
          yield* run(
            window,
            `CREATE TRIGGER full BEFORE INSERT ON device_draft_images
             BEGIN SELECT RAISE(ABORT, 'the disk is full'); END`,
          );
          const refused = window.page.waitForEvent("console", (message) =>
            message.text().includes("a draft could not be stored"),
          );
          yield* attach(window, "shelf.png", png);
          yield* promise(() => refused);
          yield* run(window, "DROP TRIGGER full");
          expect((yield* kept(window)).images).toHaveLength(count - 1);
          yield* quit(window);
          window = yield* launch(home.home, userData);
          yield* settled(widthOf(window, a), (widths) => widths.length === count);
          yield* settled(widthOf(window, a), (widths) => widths.every((width) => width === 640));
          expect((yield* kept(window)).images).toStrictEqual(Array(count).fill(png.length));
        }
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "keeps a message that could not be sent, and one whose window closed before pico answered, which Retry sends once and which goes by itself when pico has it",
    () =>
      Effect.gen(function* () {
        const { home, daemon } = yield* project();
        const userData = yield* tempDir;
        const first = yield* launch(home.home, userData);
        yield* showTree(first);
        yield* open(first, a);
        yield* daemon.stop;
        yield* settled(statusOf(first), (status) => status === "Disconnected");
        yield* type(first, a, "hi");
        yield* promise(() => conversation(first, a).field.press("Enter"));
        yield* settled(unsentIn(first, a), (lines) => lines.length === 2);
        const before = yield* unsentIn(first, a);
        expect(before[1]).toBe("hi");
        yield* Effect.sleep("1 second");
        yield* quit(first);
        const next = yield* launch(home.home, userData);
        yield* promise(() => conversation(next, a).unsent.waitFor());
        expect(yield* unsentIn(next, a)).toStrictEqual(before);
        yield* startDaemon(home);
        yield* settled(statusOf(next), (status) => status === "Connected");
        yield* click(conversation(next, a).unsent, "Retry");
        yield* promise(() => conversation(next, a).unsent.waitFor({ state: "detached" }));
        yield* settled(kept(next), ({ drafts }) => drafts.length === 0);
        yield* quit(next);

        const proxy = yield* droppingProxy(home.home);
        const window = yield* launch(proxy.home, userData);
        yield* showTree(window);
        for (const [text, hold] of [
          ["recorded", proxy.holdAnswers],
          ["not recorded", proxy.holdRequests],
        ] as const) {
          yield* open(window, b);
          const count = (yield* inputsOf(home.home, b)).length;
          yield* promise(() => conversation(window, b).field.fill(text));
          yield* hold;
          yield* promise(() => conversation(window, b).field.press("Enter"));
          if (text === "recorded")
            yield* settled(inputsOf(home.home, b), (inputs) => inputs.length > count);
          else yield* Effect.sleep("500 millis");
          expect(yield* unsentIn(window, b)).toStrictEqual([]);
          yield* reload(window);
          yield* promise(() => conversation(window, b).unsent.waitFor());
          expect(yield* unsentIn(window, b)).toStrictEqual([
            "Sending failed: the window closed before pico answered",
            text,
          ]);
          yield* proxy.drop;
          yield* settled(statusOf(window), (status) => status === "Connected");
          if (text === "not recorded") {
            yield* Effect.sleep("500 millis");
            expect(yield* unsentIn(window, b)).toHaveLength(2);
            yield* click(conversation(window, b).unsent, "Retry");
          }
          yield* promise(() => conversation(window, b).unsent.waitFor({ state: "detached" }));
          // A retried message also leaves the notice while it is on its way.
          yield* settled(kept(window), ({ drafts }) => drafts.length === 0);
        }
        expect(yield* inputsOf(home.home, b)).toStrictEqual(["recorded +0", "not recorded +0"]);
        expect(yield* inputsOf(home.home, a)).toStrictEqual(["hi +0"]);
        expect(yield* kept(window)).toStrictEqual(nothing);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "puts the focus in the message field after Discard and after Retry of an unsent message, and the next typing lands there",
    () =>
      Effect.gen(function* () {
        const { home, daemon } = yield* project();
        const window = yield* launch(home.home, yield* tempDir);
        yield* showTree(window);
        yield* open(window, a);
        const inField = () =>
          promise(() =>
            window.page.evaluate(
              () => document.activeElement?.matches("[data-message-field]") === true,
            ),
          );
        const typed = (text: string) =>
          Effect.gen(function* () {
            yield* settled(inField(), (focused) => focused);
            yield* promise(() => window.page.keyboard.type(text));
            yield* settled(valueOf(window, a), (value) => value === text);
          });
        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        yield* promise(() => conversation(window, a).field.fill("dropped"));
        yield* promise(() => conversation(window, a).field.press("Enter"));
        yield* promise(() => conversation(window, a).unsent.waitFor());
        yield* click(conversation(window, a).unsent, "Discard");
        yield* promise(() => conversation(window, a).unsent.waitFor({ state: "detached" }));
        yield* typed("after discard");

        yield* promise(() => conversation(window, a).field.fill("kept"));
        yield* promise(() => conversation(window, a).field.press("Enter"));
        yield* promise(() => conversation(window, a).unsent.waitFor());
        yield* startDaemon(home);
        yield* settled(statusOf(window), (status) => status === "Connected");
        yield* click(conversation(window, a).unsent, "Retry");
        yield* promise(() => conversation(window, a).unsent.waitFor({ state: "detached" }));
        yield* typed("after retry");
        expect(yield* inputsOf(home.home, a)).toStrictEqual(["kept +0"]);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "leaves nothing on the device once it is emptied, its image removed, its message discarded or its session deleted, while the draft of a session that was never sent stays",
    () =>
      Effect.gen(function* () {
        const { home, daemon } = yield* project();
        const userData = yield* tempDir;
        const window = yield* launch(home.home, userData);
        yield* showTree(window);
        const png = yield* drawn(quarters(640, 400));
        const holds = (count: number) =>
          settled(kept(window), ({ drafts, images }) => drafts.length + images.length === count);

        yield* type(window, a, "hello");
        yield* attach(window, "shelf.png", png);
        yield* holds(2);
        yield* click(conversation(window, a).section, "Remove shelf.png");
        yield* holds(1);
        yield* promise(() => conversation(window, a).field.fill(""));
        yield* holds(0);

        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        yield* attach(window, "shelf.png", png);
        yield* promise(() => conversation(window, a).field.press("Enter"));
        yield* promise(() => conversation(window, a).unsent.waitFor());
        yield* holds(2);
        yield* click(conversation(window, a).unsent, "Discard");
        yield* holds(0);
        yield* startDaemon(home);
        yield* settled(statusOf(window), (status) => status === "Connected");
        const script = yield* scriptOn(home.home);

        const remove = (session: string) =>
          Effect.andThen(
            script("pico/loop/archive", { session, archived: true }),
            script("pico/loop/delete", { session }),
          );
        yield* type(window, a, "hello");
        yield* attach(window, "shelf.png", png);
        yield* type(window, b, "hello");
        yield* attach(window, "shelf.png", png);
        yield* holds(4);
        yield* run(
          window,
          `INSERT INTO device_drafts
           SELECT pico, '${never}', '{"session":"${never}","start":{"workspace":"01KDVDNA006WS0A7AS7VS1W0W1","model":null},"text":"new","images":[],"messages":[]}'
           FROM device_drafts WHERE id = '${a}'`,
        );
        yield* remove(a);
        yield* settled(kept(window), ({ drafts }) => !drafts.includes(a));
        expect(yield* kept(window)).toStrictEqual({ drafts: [b, never], images: [png.length] });
        yield* quit(window);
        yield* remove(b);
        const next = yield* launch(home.home, userData);
        yield* settled(kept(next), ({ drafts }) => !drafts.includes(b));
        expect(yield* kept(next)).toStrictEqual({ drafts: [never], images: [] });
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "stays when the window loads another build of pico/composer-ui, is no other home's, and is read by a plugin beside the composer, which sees it come and go and names its own tabs, one by the draft it shows",
    () =>
      Effect.gen(function* () {
        const { home, daemon } = yield* project('[plugins."@acme/drafts-ui"]\nenabled = true\n');
        const userData = yield* tempDir;
        const window = yield* launch(home.home, userData);
        yield* showTree(window);
        yield* pickSidebar(window, "Drafts");
        const listed = texts(window.page.getByLabel("Drafts", { exact: true }).locator("li"));
        yield* type(window, b, "later\nsecond line");
        yield* settled(listed, (lines) => lines.length === 1);
        yield* type(window, a, "hello");
        yield* attach(window, "shelf.png", yield* drawn(quarters(640, 400)));
        yield* settled(listed, (lines) => lines.at(-1) === `${a}: hello [shelf.png]`);
        expect(yield* listed).toStrictEqual([`${b}: later`, `${a}: hello [shelf.png]`]);
        yield* open(window, b);
        yield* promise(() => window.page.getByRole("button", { name: `${b}: later` }).click());
        yield* showsPanels(window, [["Sessions", "later *"], ["later *"]]);
        yield* promise(() => conversation(window, b).field.fill("tomorrow"));
        yield* showsPanels(window, [["Sessions", "tomorrow *"], ["tomorrow *"]]);
        yield* promise(() => conversation(window, b).field.fill(""));
        yield* settled(listed, (lines) => lines.length === 1);
        yield* showsPanels(window, [["Sessions", "No draft *"], ["New session *"]]);
        yield* click(tabIn(window, 0, "No draft"), "Close No draft");
        yield* open(window, a);

        yield* daemon.stop;
        yield* startDaemon(yield* updateUi(home, "composer-ui"));
        yield* promise(() => window.page.waitForFunction(() => "updated" in globalThis));
        yield* promise(() => conversation(window, a).field.waitFor());
        expect(yield* valueOf(window, a)).toBe("hello");
        yield* settled(widthOf(window, a), ([width]) => width === 640);
        yield* close(window, a);
        yield* quit(window);

        const { home: other } = yield* project();
        const elsewhere = yield* launch(other.home, userData);
        yield* showTree(elsewhere);
        yield* open(elsewhere, a);
        expect(yield* valueOf(elsewhere, a)).toBe("");
        yield* promise(() => conversation(elsewhere, a).field.fill("of the other home"));
        yield* settled(kept(elsewhere), ({ drafts }) => drafts.length === 2);
        yield* quit(elsewhere);
        const back = yield* launch(home.home, userData);
        yield* open(back, a);
        expect(yield* valueOf(back, a)).toBe("hello");
      }).pipe(Effect.scoped),
    240_000,
  );
});
