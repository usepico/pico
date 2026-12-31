import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import { keysButton, mod, press } from "../test/keys-home.ts";
import { openFromMenu, openFromTree, panels, promise, settled } from "../test/layout-window.ts";
import { asking, FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";

const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const model = { provider: "anthropic", model: "claude-fable-5" };

const three = [
  {
    question: "Which model reviews commands?",
    options: [{ label: "The cheap one", detail: "About 2 s each" }, { label: "The session's" }],
  },
  { question: "Show refused commands in the conversation?", options: [{ label: "Yes" }] },
  { question: "What should happen on a timeout?" },
];

const lastUserText = (body: unknown) => {
  const { messages } = body as {
    readonly messages: ReadonlyArray<{ readonly role: string; readonly content: unknown }>;
  };
  const content = messages.filter(({ role }) => role === "user").at(-1)?.content;
  return typeof content === "string"
    ? content
    : (content as ReadonlyArray<{ readonly text?: string }>).map(({ text }) => text ?? "").join("");
};

const start = (text: string) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith();
    yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const project = `${home.dir}/demo`;
    yield* makeDirectory(project);
    const { id } = (yield* script("pico/workspaces/create", {
      name: "demo",
      projects: [project],
    })) as { readonly id: string };
    yield* script("pico/loop/create", { id: s1, cwd: project, model });
    yield* script("pico/workspaces/open", { workspace: id, session: s1 });
    yield* script("pico/loop/send", {
      session: s1,
      id: "01KDVDNAZ9GMVY4WV0000000A1",
      text,
    });
    const window = yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home.home],
      env: envWith(yield* tempDir),
    });
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* openFromTree(window, s1);
    return {
      home,
      script,
      window,
      conversation: window.page.locator('[aria-label="Conversation"]'),
    };
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the ask card in the desktop window", (it) => {
  it.effect(
    "takes the message field's place for three questions, keeps the picks through a reload, and sends one message that the model reads",
    () =>
      Effect.gen(function* () {
        const { home, window, conversation } = yield* start(asking(three));
        const { page } = window;
        const card = page.locator("[data-ask-card]");
        yield* promise(() => card.waitFor({ timeout: 20_000 }));
        expect(yield* promise(() => page.getByRole("textbox", { name: "Message" }).count())).toBe(
          0,
        );
        expect(yield* promise(() => card.getByText("1 of 3").count())).toBe(1);
        expect(home.requests).toHaveLength(1);

        yield* promise(() => card.getByRole("radio", { name: /The cheap one/u }).check());
        yield* promise(() => card.getByRole("button", { name: "Next", exact: true }).click());
        yield* promise(() => card.getByText("2 of 3").waitFor());
        yield* promise(() => card.getByRole("button", { name: "Skip" }).click());
        yield* promise(() => card.getByText("3 of 3").waitFor());
        yield* promise(() =>
          card.getByRole("textbox", { name: "Your own answer" }).fill("refuse on timeout"),
        );

        yield* promise(() => page.reload());
        yield* promise(() => card.waitFor({ timeout: 20_000 }));
        expect(
          yield* promise(() => card.getByRole("radio", { name: /The cheap one/u }).isChecked()),
        ).toBe(true);
        for (let n = 0; n < 3; n += 1)
          yield* promise(() => card.getByRole("button", { name: "Next question" }).click());
        yield* promise(() => card.getByRole("heading", { name: "Review your answers" }).waitFor());
        yield* promise(() => card.getByRole("button", { name: "Send", exact: true }).click());

        yield* promise(() =>
          conversation
            .getByText("Reply to: 1. Which model reviews commands?", { exact: false })
            .first()
            .waitFor({ timeout: 20_000 }),
        );
        expect(yield* promise(() => card.count())).toBe(0);
        const message = lastUserText(home.requests.at(-1)?.body);
        expect(message).toBe(
          [
            "1. Which model reviews commands?",
            "→ The cheap one: About 2 s each",
            "2. Show refused commands in the conversation?",
            "→ (no answer)",
            "3. What should happen on a timeout?",
            "→ refuse on timeout",
          ].join("\n"),
        );
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "puts the focus in the message field, with the draft kept, when the last answer is sent",
    () =>
      Effect.gen(function* () {
        const { window, script } = yield* start("hello");
        const { page } = window;
        const card = page.locator("[data-ask-card]");
        const field = page.locator("[data-message-field]");
        yield* promise(() => field.click());
        yield* promise(() => page.keyboard.type("draft"));
        yield* script("pico/loop/send", {
          session: s1,
          id: "01KDVDNAZ9GMVY4WV0000000A2",
          text: asking(three),
        });
        yield* promise(() => card.waitFor({ timeout: 20_000 }));
        yield* promise(() => card.getByRole("radio", { name: /The cheap one/u }).check());
        for (let n = 0; n < 3; n += 1)
          yield* promise(() => card.getByRole("button", { name: "Next question" }).click());
        yield* promise(() => card.getByRole("heading", { name: "Review your answers" }).waitFor());
        yield* promise(() => card.getByRole("button", { name: "Send", exact: true }).click());
        yield* promise(() => card.waitFor({ state: "detached", timeout: 20_000 }));
        yield* settled(
          promise(() =>
            page.evaluate(() => document.activeElement?.hasAttribute("data-message-field")),
          ),
          (is) => is === true,
        );
        yield* promise(() => page.keyboard.type("X"));
        expect(yield* promise(() => field.innerText())).toBe("draftX");
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "puts the focus where the person answers when a key or the sidebar shows the session, on the field of a question and on the heading of the review, and the next shortcut works",
    () =>
      Effect.gen(function* () {
        const { window } = yield* start(asking(three));
        const { page } = window;
        const card = page.locator("[data-ask-card]");
        yield* promise(() => card.waitFor({ timeout: 20_000 }));
        yield* promise(() => keysButton(window).waitFor());
        const where = () =>
          promise(() =>
            page.evaluate(() => {
              const active = document.activeElement;
              return {
                inCard: active?.closest("[data-ask-card]") != null,
                what: active?.getAttribute("aria-label") ?? active?.textContent ?? null,
              };
            }),
          );
        const own = { inCard: true, what: "Your own answer" };

        yield* openFromMenu(window, 0, "Settings");
        yield* press(window, mod("l"));
        yield* settled(where(), (now) => now.what === own.what);
        yield* promise(() => page.keyboard.type("hello"));
        expect(
          yield* promise(() => card.getByRole("textbox", { name: "Your own answer" }).inputValue()),
        ).toBe("hello");

        yield* openFromMenu(window, 0, "Settings");
        yield* openFromTree(window, s1);
        yield* settled(where(), (now) => now.what === own.what);

        for (let n = 0; n < 3; n += 1)
          yield* promise(() => card.getByRole("button", { name: "Next question" }).click());
        yield* promise(() => card.getByRole("heading", { name: "Review your answers" }).waitFor());
        yield* openFromMenu(window, 0, "Settings");
        yield* press(window, mod("l"));
        yield* settled(where(), (now) => now.what === "Review your answers");

        yield* press(window, mod("w"));
        yield* settled(panels(window), (shown) =>
          shown.flat().every((title) => !title.startsWith("ask:")),
        );
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "ends with the focus in the answer field, and not on the question, when a tab with a question open is reopened by a key or from the sidebar",
    () =>
      Effect.gen(function* () {
        const { window } = yield* start(asking(three));
        const { page } = window;
        const card = page.locator("[data-ask-card]");
        yield* promise(() => card.waitFor({ timeout: 20_000 }));
        yield* promise(() => keysButton(window).waitFor());
        const answer = () =>
          promise(() =>
            page.evaluate(
              () => document.activeElement?.getAttribute("aria-label") === "Your own answer",
            ),
          );
        const stays = Effect.gen(function* () {
          yield* settled(answer(), (is) => is);
          yield* promise(() => page.waitForTimeout(1_000));
          expect(yield* answer()).toBe(true);
        });

        yield* press(window, mod("w"));
        yield* settled(panels(window), (shown) => shown.at(-1)?.length === 0);
        yield* press(window, mod("Shift+t"));
        yield* stays;

        yield* press(window, mod("w"));
        yield* settled(panels(window), (shown) => shown.at(-1)?.length === 0);
        yield* openFromTree(window, s1);
        yield* stays;
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "ends with the focus in the answer field when the question reaches a reopened tab after the message field has the focus",
    () =>
      Effect.gen(function* () {
        const { window, script } = yield* start("hello");
        const { page } = window;
        yield* promise(() => keysButton(window).waitFor());
        yield* press(window, mod("w"));
        yield* settled(panels(window), (shown) => shown.at(-1)?.length === 0);
        yield* press(window, mod("Shift+t"));
        yield* settled(
          promise(() =>
            page.evaluate(() => document.activeElement?.hasAttribute("data-message-field")),
          ),
          (is) => is === true,
        );
        yield* script("pico/loop/send", {
          session: s1,
          id: "01KDVDNAZ9GMVY4WV0000000A3",
          text: asking(three),
        });
        const answer = () =>
          promise(() =>
            page.evaluate(
              () => document.activeElement?.getAttribute("aria-label") === "Your own answer",
            ),
          );
        yield* settled(answer(), (is) => is);
        yield* promise(() => page.waitForTimeout(1_000));
        expect(yield* answer()).toBe(true);
      }).pipe(Effect.scoped),
    180_000,
  );
});
