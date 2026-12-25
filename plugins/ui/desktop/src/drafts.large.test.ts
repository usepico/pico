import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { drawn, quarters } from "@usepico/images/testing";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp, type Window } from "../test/electron.ts";
import { click, openFromMenu, panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";

const a = "01KDVDNA006WS0A7AS7VS1T4S1";
const b = "01KDVDNA006WS0A7AS7VS1T4S2";

const Read = Schema.Struct({
  entries: Schema.Array(Schema.Struct({ kind: Schema.String, data: Schema.Unknown })),
});

const Request = Schema.Struct({
  messages: Schema.Array(
    Schema.Struct({
      content: Schema.Array(
        Schema.Struct({ type: Schema.String, text: Schema.optional(Schema.String) }),
      ),
    }),
  ),
});

// A window that shows the session tree of a pico with the sessions a and b.
const project = Effect.gen(function* () {
  const home = yield* picoHomeWith();
  const daemon = yield* startDaemon(home);
  const script = yield* scriptOn(home.home);
  const { id: workspace } = (yield* script("pico/workspaces/create", {
    name: "demo",
    projects: [home.dir],
  })) as { readonly id: string };
  for (const id of [a, b]) {
    yield* script("pico/loop/create", {
      id,
      cwd: home.dir,
      model: { provider: "anthropic", model: "claude-fable-5" },
    });
    yield* script("pico/workspaces/open", { workspace, session: id });
  }
  const window = yield* openApp(yield* BuiltApp, {
    userData: yield* tempDir,
    args: ["--home", home.home],
    env: envWith(yield* tempDir),
  });
  yield* settled(panels(window), (shown) => shown.length === 1);
  yield* openFromMenu(window, 0, "pico/workspaces-ui/tree");
  return { home, daemon, window };
});

const conversation = ({ page }: Window, session: string) => {
  const section = page.locator(`section[aria-label="Session ${session}"]`);
  return {
    section,
    field: section.getByRole("textbox", { name: "Message" }),
    images: section.getByLabel("Attached images").locator("img"),
    unsent: section.getByLabel("Unsent message"),
  };
};

const open = (window: Window, session: string) =>
  promise(async () => {
    const sessions = window.page.locator('nav[aria-label="Sessions"]');
    await sessions.getByRole("button", { name: session }).click();
    await conversation(window, session).field.waitFor();
  });

const close = (window: Window, session: string) =>
  Effect.andThen(
    click(window.page.locator("body"), "Close pico/conversation-ui/conversation"),
    promise(() => conversation(window, session).section.waitFor({ state: "detached" })),
  );

const statusOf = ({ page }: Window) =>
  promise(() => page.locator("#root").getByRole("status").innerText());

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the draft of a conversation in the desktop window", (it) => {
  it.effect(
    "takes fast typing in the middle of the text, and is there with its image after its tab closed and another session showed, to be sent once",
    () =>
      Effect.gen(function* () {
        const { home, window } = yield* project;
        const { field, images } = conversation(window, a);
        yield* open(window, a);
        const png = yield* drawn(quarters(640, 400));
        yield* promise(async () => {
          await field.pressSequentially("why is the shelf crooked?");
          for (let at = 0; at < "crooked?".length; at++) await field.press("ArrowLeft");
          await field.pressSequentially("in the second photo so ");
          await window.page
            .getByLabel("Attach images", { exact: true })
            .setInputFiles({ name: "shelf.png", mimeType: "image/png", buffer: Buffer.from(png) });
          await images.waitFor();
        });
        const text = "why is the shelf in the second photo so crooked?";
        expect(yield* promise(() => field.inputValue())).toBe(text);

        yield* close(window, a);
        yield* open(window, b);
        const other = conversation(window, b);
        expect(yield* promise(() => other.field.inputValue())).toBe("");
        expect(yield* promise(() => other.images.count())).toBe(0);
        yield* close(window, b);
        yield* open(window, a);
        expect(yield* promise(() => field.inputValue())).toBe(text);
        const width = promise(() =>
          images.evaluate((image) => (image as HTMLImageElement).naturalWidth),
        );
        yield* settled(width, (drawnWidth) => drawnWidth > 0);
        expect(yield* width).toBe(640);

        yield* click(conversation(window, a).section, "Send");
        yield* settled(
          Effect.sync(() => home.requests.length),
          (made) => made === 1,
        );
        const { messages } = yield* Effect.orDie(
          Schema.decodeUnknownEffect(Request)(home.requests[0]?.body),
        );
        const parts = messages.flatMap(({ content }) => content);
        expect(parts.filter(({ type }) => type === "image")).toHaveLength(1);
        expect(parts.flatMap(({ text }) => text ?? [])).toStrictEqual([text]);
        yield* close(window, a);
        yield* open(window, a);
        expect(yield* promise(() => field.inputValue())).toBe("");
        expect(yield* promise(() => images.count())).toBe(0);
      }).pipe(Effect.scoped),
    180_000,
  );

  // While the keys arrive, 3 ms pass between any two times the window reads its clock, so the 5 ms its
  // fibers may run for end inside the work of the first key.
  it.effect(
    "keeps every letter when the keys arrive in a window that is too slow for them",
    () =>
      Effect.gen(function* () {
        const { window } = yield* project;
        const { field } = conversation(window, a);
        yield* open(window, a);
        const text = "why is the shelf crooked?";
        yield* promise(() =>
          field.evaluate(async (element, keys) => {
            const area = element as HTMLTextAreaElement;
            const now = performance.now.bind(performance);
            let slow = 0;
            performance.now = () => now() + (slow += 3);
            for (const key of keys) {
              area.setRangeText(key, area.selectionStart, area.selectionEnd, "end");
              area.dispatchEvent(new InputEvent("input", { bubbles: true, data: key }));
              await Promise.resolve();
            }
            performance.now = now;
          }, text.split("")),
        );
        expect(yield* promise(() => field.inputValue())).toBe(text);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "shows a message whose sending failed after its tab closed, and Retry records it once",
    () =>
      Effect.gen(function* () {
        const { home, daemon, window } = yield* project;
        const { section, field, unsent } = conversation(window, a);
        yield* open(window, a);
        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        yield* promise(() => field.fill("hi"));
        yield* promise(() => field.press("Enter"));
        yield* close(window, a);
        yield* open(window, a);
        yield* promise(() => unsent.getByText("hi", { exact: true }).waitFor());
        expect(yield* promise(() => unsent.getByRole("alert").innerText())).toContain(
          "Sending failed: ",
        );

        yield* startDaemon(home);
        yield* settled(statusOf(window), (status) => status === "Connected");
        yield* click(unsent, "Retry");
        yield* promise(() => section.getByText("Reply to: hi").waitFor());
        const script = yield* scriptOn(home.home);
        const { entries } = yield* Effect.orDie(
          Effect.flatMap(
            script("pico/transcript/read", { session: a, limit: 100 }),
            Schema.decodeUnknownEffect(Read),
          ),
        );
        expect(entries.filter(({ kind }) => kind === "input")).toHaveLength(1);
        expect(yield* promise(() => unsent.count())).toBe(0);
      }).pipe(Effect.scoped),
    180_000,
  );
});
