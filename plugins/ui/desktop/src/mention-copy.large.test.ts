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
const twoLines = `One ${chip("[id].tsx")}\nsecond ${chip("100%.md")} line`;
const plain = "nothing to mention here";

// Off CI the clipboard is that of the person at this computer, so the window copies with an event that has a
// clipboard of its own, and the text the browser would have copied is the selection.
const usesClipboard = process.env["CI"] !== undefined;

const copied = ({ app, page }: Window) =>
  promise(async () => {
    if (usesClipboard) {
      await app.evaluate(({ clipboard }) => clipboard.writeText("stale"));
      await page.keyboard.press("ControlOrMeta+c");
      return app.evaluate(({ clipboard }) => clipboard.readText());
    }
    return page.evaluate(() => {
      const data = new DataTransfer();
      const event = new ClipboardEvent("copy", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      });
      (document.activeElement ?? document.body).dispatchEvent(event);
      return event.defaultPrevented
        ? data.getData("text/plain")
        : (getSelection()?.toString() ?? "");
    });
  });

const pasted = ({ page }: Window, field: Locator, text: string) =>
  promise(() =>
    field.evaluate((element, given) => {
      const data = new DataTransfer();
      data.setData("text/plain", given);
      element.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, text),
  ).pipe(Effect.andThen(promise(() => page.waitForTimeout(100))));

const chipNames = (field: Locator) =>
  promise(() =>
    field
      .getByTestId("composer-ui/chip")
      .evaluateAll((all) => all.map((one) => one.getAttribute("aria-label"))),
  );

const selected = ({ page }: Window) =>
  promise(() => page.evaluate(() => getSelection()?.toString() ?? ""));

// Waits until the box of the target has stayed where it is, since a reply or its footer moves what is below.
const still = ({ page }: Window, target: Locator) =>
  promise(async () => {
    let [last, same] = ["", 0];
    for (let at = 0; at < 50 && same < 4; at += 1) {
      const box = JSON.stringify(await target.boundingBox());
      same = box === last ? same + 1 : 0;
      last = box;
      await page.waitForTimeout(100);
    }
    if (same < 4) throw new Error("the layout does not settle");
  });

const boxOf = async (target: Locator) => {
  const box = await target.boundingBox();
  if (box === null) throw new Error("no box");
  return box;
};

const tripleClick = (window: Window, target: Locator, inner: Locator = target) =>
  Effect.gen(function* () {
    yield* promise(() => inner.scrollIntoViewIfNeeded());
    yield* still(window, target);
    yield* promise(async () => {
      const [box, at] = [await boxOf(target), await boxOf(inner)];
      await window.page.mouse.click(box.x + 6, at.y + at.height / 2, { clickCount: 3 });
    });
  });

const drag = (window: Window, from: Locator, to: Locator) =>
  Effect.gen(function* () {
    yield* promise(() => from.scrollIntoViewIfNeeded());
    yield* still(window, from);
    yield* still(window, to);
    yield* promise(async () => {
      const { mouse } = window.page;
      const [a, b] = [await boxOf(from), await boxOf(to)];
      await mouse.move(a.x + 6, a.y + a.height / 2);
      await mouse.down();
      await mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
      await mouse.up();
    });
  });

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

        yield* tripleClick(window, bubble(plain));
        expect(yield* copied(window)).toBe(yield* selected(window));
        expect(yield* selected(window)).toContain(plain);
        expect(yield* copied(window)).not.toContain("mention:");

        yield* send(stored, 2);
        const m = bubble("Look");
        yield* tripleClick(window, m);
        expect(yield* copied(window)).toBe(stored);
        yield* promise(async () => {
          await field.click();
          await page.keyboard.press("ControlOrMeta+a");
          await page.keyboard.press("Delete");
        });
        yield* pasted(window, field, stored);
        expect(yield* chipNames(field)).toStrictEqual(["[id].tsx", "100%.md"]);

        yield* promise(() =>
          m.evaluate((p) => {
            const r = document.createRange();
            r.setStart(p, 0);
            r.setEnd(p, p.childNodes.length);
            getSelection()?.removeAllRanges();
            getSelection()?.addRange(r);
          }),
        );
        expect(yield* copied(window)).toBe(stored);

        yield* range("Look", "please");
        expect(yield* copied(window)).toBe(stored.slice(2, -3));

        const reply = section.getByText(replyTo("Look"));
        yield* drag(window, m, reply);
        const into = yield* selected(window);
        expect(into).toContain("@[id].tsx and @100%.md please");
        expect(into).toContain("Reply to: Lo");
        expect(yield* copied(window)).toBe(into);

        yield* drag(window, bubble(plain), m);
        const from = yield* selected(window);
        expect(from).toContain(plain);
        expect(from).toContain("Look @[id].tsx");
        expect(yield* copied(window)).toBe(from);

        yield* send(twoLines, 4);
        const lines = bubble("second");
        const second = lines.getByTestId("composer-ui/chip").filter({ hasText: "100%.md" });
        yield* tripleClick(window, lines, second);
        expect(yield* selected(window)).toBe("second @100%.md line\n\n");
        expect(yield* copied(window)).toBe(`second ${chip("100%.md")} line`);

        yield* send(holding(stored), 6);
        yield* tripleClick(window, bubble("hold:"));
        expect(yield* copied(window)).toBe(holding(stored));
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
        const sent = section.getByTestId("conversation-ui/user-bubble").filter({ hasText: "Look" });
        yield* tripleClick(window, sent);
        expect(yield* copied(window)).toBe(stored);

        const mine = `Mine ${chip("other.md")} end`;
        yield* pasted(window, field, mine);
        yield* settled(
          promise(() => field.getByTestId("composer-ui/chip").count()),
          (shown) => shown === 1,
        );
        yield* promise(async () => {
          await field.click();
          await page.keyboard.press("ControlOrMeta+a");
          await page.waitForTimeout(100);
        });
        expect(yield* copied(window)).toBe(mine);

        yield* promise(() => page.keyboard.press("Delete"));
        yield* pasted(window, field, stored);
        yield* daemon.stop;
        yield* promise(() => field.press("Enter"));
        const unsent = section.getByLabel("Unsent message");
        yield* promise(() => unsent.waitFor({ timeout: 15_000 }));
        yield* tripleClick(window, unsent.locator("p").filter({ hasText: "Look" }));
        expect(yield* copied(window)).toBe(stored);
      }).pipe(Effect.scoped),
    300_000,
  );
});
