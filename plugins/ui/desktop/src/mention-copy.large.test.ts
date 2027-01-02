import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Locator } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { writeMention } from "@usepico/mentions/api";
import { BuiltApp, type Window } from "../test/electron.ts";
import { launch, openFromTree, panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty, holding, picoHomeWith, replyTo, scriptOn, startDaemon } from "../test/pico.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";

let inputs = 0;
const inputId = () => `01KDVDNAZ9GMVY4WD7SY5WX${String(++inputs).padStart(3, "0")}`;

const world = Effect.gen(function* () {
  const home = yield* picoHomeWith();
  const daemon = yield* startDaemon(home);
  const script = yield* scriptOn(home.home);
  const project = `${home.dir}/demo`;
  const { id } = (yield* script("pico/workspaces/create", {
    name: "demo",
    projects: [project],
  })) as { readonly id: string };
  yield* script("pico/loop/create", { id: s1, cwd: project, model });
  yield* script("pico/workspaces/open", { workspace: id, session: s1 });
  yield* script("pico/loop/send", { session: s1, id: inputId(), text: "first" });
  const window = yield* launch(home.home, yield* tempDir);
  return { daemon, script, window };
});

const sectionOf = (window: Window) =>
  window.page.locator(`.pico-space-dock:not([hidden]) section[aria-label="Session ${s1}"]`);

const chipsIn = (window: Window) =>
  sectionOf(window).getByTestId("conversation-ui/user-bubble").getByTestId("composer-ui/chip");

type Shown = Pick<Effect.Success<typeof world>, "window" | "script">;

// Sends the text as a message, and waits until its chips are drawn and pico has answered it, since the
// answer moves what is below. A held message is never answered.
const say = ({ window, script }: Shown, text: string, count: number) =>
  Effect.gen(function* () {
    yield* script("pico/loop/send", { session: s1, id: inputId(), text });
    yield* settled(
      promise(() => chipsIn(window).filter({ visible: true }).count()),
      (shown) => shown === count,
      "20 seconds",
    );
    if (!text.startsWith(holding("")))
      yield* promise(() =>
        sectionOf(window)
          .getByText(replyTo(text.slice(0, 4)))
          .waitFor({ timeout: 10_000 }),
      );
  });

// Opens the session from the tree, and sends the first message.
const sending = (w: Shown, text: string, count: number) =>
  Effect.gen(function* () {
    yield* settled(panels(w.window), (shown) => shown.length === 1);
    yield* openFromTree(w.window, s1);
    yield* promise(() =>
      sectionOf(w.window).getByText(replyTo("first")).waitFor({ timeout: 10_000 }),
    );
    yield* say(w, text, count);
  });

const chip = (label: string) =>
  writeMention({ label, type: "pico/files-tools/file", id: `/${label}` });

const stored = `Look ${chip("[id].tsx")} and ${chip("100%.md")} please`;
const twoLines = `First ${chip("[id].tsx")}\nsecond ${chip("100%.md")} line`;
const plain = "nothing to mention here";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("copying a sent message", (it) => {
  it.effect(
    "gives its text with the mention markers for a triple-click, a script-selected paragraph and a selection inside it, and leaves a selection that goes beyond it to the browser",
    () =>
      Effect.gen(function* () {
        const w = yield* world;
        const { window } = w;
        const { page } = window;
        const section = sectionOf(window);
        yield* sending(w, plain, 0);
        const bubble = (text: string) =>
          section.getByTestId("conversation-ui/user-bubble").filter({ hasText: text });
        const field = section.getByRole("textbox", { name: "Message" });
        const send = (text: string, chips: number) => say(w, text, chips);
        const clipboard = () =>
          promise(async () => {
            await page.evaluate(() => navigator.clipboard.writeText("stale"));
            await page.keyboard.press("Control+c");
            return page.evaluate(() => navigator.clipboard.readText());
          });
        const pasted = () =>
          Effect.gen(function* () {
            yield* promise(async () => {
              await field.click();
              await page.keyboard.press("Control+a");
              await page.keyboard.press("Delete");
              await page.keyboard.press("Control+v");
            });
            return yield* promise(() =>
              field
                .getByTestId("composer-ui/chip")
                .evaluateAll((all) => all.map((one) => one.getAttribute("aria-label"))),
            );
          });
        const tripleClick = (target: Locator, inner: Locator = target) =>
          promise(async () => {
            await inner.scrollIntoViewIfNeeded();
            const [box, at] = [await target.boundingBox(), await inner.boundingBox()];
            if (box === null || at === null) throw new Error("no box");
            const [x, y] = [box.x + 6, at.y + at.height / 2];
            await page.mouse.click(x, y, { clickCount: 3 });
          });
        const range = (from: string, to: string) =>
          promise(() =>
            page.evaluate(
              ([a, b]) => {
                const at = (text: string) => {
                  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
                  for (let n = walker.nextNode(); n !== null; n = walker.nextNode())
                    if (n.textContent?.includes(text) === true) return n;
                  throw new Error(`no text ${text}`);
                };
                const [x, y] = [at(a as string), at(b as string)];
                const r = document.createRange();
                r.setStart(x, (x.textContent as string).indexOf(a as string) + 2);
                r.setEnd(y, (y.textContent as string).indexOf(b as string) + 3);
                getSelection()?.removeAllRanges();
                getSelection()?.addRange(r);
              },
              [from, to],
            ),
          );

        yield* send(stored, 2);
        const m = bubble("Look");
        yield* tripleClick(m);
        expect(yield* clipboard()).toBe(stored);
        expect(yield* pasted()).toStrictEqual(["[id].tsx", "100%.md"]);

        yield* promise(() =>
          m.evaluate((p) => {
            const r = document.createRange();
            r.setStart(p, 0);
            r.setEnd(p, p.childNodes.length);
            getSelection()?.removeAllRanges();
            getSelection()?.addRange(r);
          }),
        );
        expect(yield* clipboard()).toBe(stored);

        yield* range("Look", "please");
        expect(yield* clipboard()).toBe(stored.slice(2, -3));

        yield* range("Look", "Reply to: Look");
        expect(yield* clipboard()).toContain("@[id].tsx and @100%.md");
        yield* range(plain, "Look");
        expect(yield* clipboard()).not.toContain("mention:");

        yield* tripleClick(bubble(plain));
        expect(yield* clipboard()).not.toContain("mention:");
        expect(yield* clipboard()).toContain(plain);

        yield* send(twoLines, 4);
        const lines = bubble("second");
        const second = lines.getByTestId("composer-ui/chip").last();
        yield* tripleClick(lines, second);
        const line = yield* promise(() => page.evaluate(() => getSelection()?.toString() ?? ""));
        expect(line).toBe("second @100%.md line\n\n");
        expect(yield* clipboard()).toBe(`second ${chip("100%.md")} line`);

        yield* send(holding(stored), 6);
        yield* tripleClick(bubble("hold:"));
        expect(yield* clipboard()).toBe(holding(stored));
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "gives the markers of a message that could not be sent, and leaves the copy of the message field to the field",
    () =>
      Effect.gen(function* () {
        const w = yield* world;
        const { window, daemon } = w;
        const { page } = window;
        const section = sectionOf(window);
        yield* sending(w, stored, 2);
        const field = section.getByRole("textbox", { name: "Message" });
        const clipboard = () =>
          promise(async () => {
            await page.evaluate(() => navigator.clipboard.writeText("stale"));
            await page.keyboard.press("Control+c");
            return page.evaluate(() => navigator.clipboard.readText());
          });
        const sent = section.getByTestId("conversation-ui/user-bubble").filter({ hasText: "Look" });
        const box = yield* promise(() => sent.boundingBox());
        if (box === null) throw new Error("no box");
        yield* promise(() =>
          page.mouse.click(box.x + 6, box.y + box.height / 2, { clickCount: 3 }),
        );
        expect(yield* clipboard()).toBe(stored);

        yield* promise(async () => {
          await field.click();
          await page.keyboard.press("Control+v");
        });
        yield* settled(
          promise(() => field.getByTestId("composer-ui/chip").count()),
          (shown) => shown === 2,
        );
        yield* promise(() => page.keyboard.press("Control+a"));
        expect(yield* clipboard()).toBe(stored);

        yield* daemon.stop;
        yield* promise(() => page.keyboard.press("Enter"));
        const unsent = section.getByLabel("Unsent message");
        yield* promise(() => unsent.waitFor({ timeout: 15_000 }));
        const text = unsent.locator("p").filter({ hasText: "Look" });
        const at = yield* promise(() => text.boundingBox());
        if (at === null) throw new Error("no box");
        yield* promise(() => page.mouse.click(at.x + 6, at.y + at.height / 2, { clickCount: 3 }));
        expect(yield* clipboard()).toBe(stored);
      }).pipe(Effect.scoped),
    300_000,
  );
});
