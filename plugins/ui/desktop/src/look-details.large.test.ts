import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, shownOnLinux } from "../test/electron.ts";
import { openFromTree, panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, replyTo, saying, scriptOn, startDaemon } from "../test/pico.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";

// A window with s1 open beside the tree, and a function that sends s1 a message.
const opened = Effect.gen(function* () {
  const home = yield* picoHomeWith();
  yield* startDaemon(home);
  const script = yield* scriptOn(home.home);
  const project = `${home.dir}/demo`;
  yield* makeDirectory(project);
  const { id } = (yield* script("pico/workspaces/create", {
    name: "demo",
    projects: [project],
  })) as {
    readonly id: string;
  };
  yield* script("pico/loop/create", { id: s1, cwd: project, model });
  yield* script("pico/workspaces/open", { workspace: id, session: s1 });
  let sent = 0;
  const send = (text: string) =>
    script("pico/loop/send", {
      session: s1,
      id: `01KDVDNAZ9GMVY4WD7SY5WZ${String(++sent).padStart(3, "0")}`,
      text,
    });
  yield* send("first");
  const window = yield* openApp(yield* BuiltApp, {
    userData: yield* tempDir,
    args: ["--home", home.home],
    env: envWith(yield* tempDir),
  });
  yield* shownOnLinux(window);
  yield* settled(panels(window), (shown) => shown.length === 1);
  yield* openFromTree(window, s1);
  const conversation = window.page.locator(`section[aria-label="Session ${s1}"]`);
  yield* promise(() => conversation.getByText(replyTo("first")).waitFor({ timeout: 5_000 }));
  return { send, conversation, window };
});

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the rows of a conversation in the desktop window", (it) => {
  it.effect(
    "gives a bullet item that has no text yet the height of one line",
    () =>
      Effect.gen(function* () {
        const { send, conversation } = yield* opened;
        yield* send(saying("- a\n- b"));
        const items = conversation.locator("ul > li");
        yield* settled(
          promise(() => items.allInnerTexts()),
          (texts) => texts.length === 2,
        );
        const [lined, emptied] = yield* promise(() =>
          items.filter({ hasText: /^a$/u }).evaluate((item) => {
            const empty = item.cloneNode() as Element;
            item.after(empty);
            const heights = [item, empty].map((each) => each.getBoundingClientRect().height);
            empty.remove();
            return heights;
          }),
        );
        expect(emptied).toBeCloseTo(lined ?? 0, 0);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect.each([
    { how: "Enter", opens: "the keyboard opens" },
    { how: "tap", opens: "a tap opens" },
  ] as const)(
    "keeps the button of a step where it was, and in view, when $opens its detail below it",
    ({ how }) =>
      Effect.gen(function* () {
        const { send, conversation } = yield* opened;
        yield* send("tool: seq 1 300");
        const fold = conversation.getByRole("button", { name: /^Worked for/u });
        yield* promise(() => fold.waitFor({ timeout: 15_000 }));
        // Opens the step's button by Enter or by a touch tap, and tells whether it stayed within 2 px of its place and in view.
        const step = (name: string | RegExp) =>
          promise(async () => {
            const button = conversation.getByRole("button", { name });
            const at = () =>
              button.evaluate((element) => {
                const view = element
                  .closest('[aria-label="Conversation"]')
                  ?.getBoundingClientRect();
                const { top, bottom } = element.getBoundingClientRect();
                return [
                  top - (view?.top ?? 0),
                  view !== undefined && bottom > view.top && top < view.bottom,
                ] as const;
              });
            const [before] = await at();
            if (how === "Enter") {
              await button.focus();
              await conversation.page().keyboard.press("Enter");
            } else {
              await button.scrollIntoViewIfNeeded();
              const box = await button.boundingBox();
              const touch = await conversation.page().context().newCDPSession(conversation.page());
              const point = { x: (box?.x ?? 0) + 20, y: (box?.y ?? 0) + (box?.height ?? 0) / 2 };
              await touch.send("Input.dispatchTouchEvent", {
                type: "touchStart",
                touchPoints: [point],
              });
              await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
              await touch.detach();
            }
            await conversation.page().waitForTimeout(800);
            const [after, seen] = await at();
            return [Math.abs(after - before) <= 2, seen];
          });
        expect([yield* step(/^Worked for/u), yield* step("bash")]).toStrictEqual([
          [true, true],
          [true, true],
        ]);
      }).pipe(Effect.scoped),
    180_000,
  );
});
