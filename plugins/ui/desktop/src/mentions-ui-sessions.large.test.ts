import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { a, b, conversation, inputsOf } from "../test/drafts.ts";
import { BuiltApp, envWith, openApp, quit } from "../test/electron.ts";
import {
  click,
  newSpace,
  pickSidebar,
  promise,
  sessionRow,
  settled,
  statusOf,
} from "../test/layout-window.ts";
import {
  closed,
  explained,
  listOf,
  opened,
  shapeOf,
  skillMarker,
  slowPico,
  work,
} from "../test/mentions-window.ts";
import { FirstParty, startDaemon } from "../test/pico.ts";
import { storedLayout } from "../test/presets.ts";
import { spaceTitled } from "../test/space-title.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("a chip of @ through failures, restarts and other views in the desktop window", (it) => {
  it.effect(
    "keeps a chip in a message whose sending failed, and Retry sends its marker once",
    () =>
      Effect.gen(function* () {
        const { home, daemon, window, field, problems } = yield* opened();
        const { page } = window;
        const { section, unsent } = conversation(window, a);
        yield* promise(() => field.click());
        yield* promise(() => page.keyboard.type("@kelp"));
        yield* explained(
          window,
          problems,
          settled(listOf(window), (l) => l.options.length > 0),
        );
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(shapeOf(field), (text) => text === "[kelp-notes] ");
        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        yield* promise(() => page.keyboard.type("go"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* promise(() => unsent.getByRole("alert").waitFor());
        const chips = yield* promise(() => unsent.locator("[data-mention]").allInnerTexts());
        expect(chips).toStrictEqual(["@kelp-notes"]);
        yield* startDaemon(home);
        yield* settled(statusOf(window), (status) => status === "Connected");
        yield* click(unsent, "Retry");
        yield* promise(() => section.getByText("Reply to:").waitFor());
        expect(yield* inputsOf(home.home, a)).toStrictEqual([
          `${skillMarker(home.dir, "kelp-notes")} go +0`,
        ]);
        console.warn("RUN failed send and retry: unsent chips", chips, "sent once");
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "shows the chips of a draft again after the window restarts",
    () =>
      Effect.gen(function* () {
        const { home, window, userData, field, problems } = yield* opened();
        const { page } = window;
        yield* promise(() => field.click());
        for (const query of ["@kelp", "@harbor-r"]) {
          yield* promise(() => page.keyboard.type(query));
          yield* explained(
            window,
            problems,
            settled(listOf(window), (l) => l.options.length > 0),
          );
          yield* promise(() => page.keyboard.press("Enter"));
        }
        yield* promise(() => page.keyboard.type("later"));
        const before = "[kelp-notes] [harbor-review] later";
        yield* settled(shapeOf(field), (text) => text === before);
        yield* promise(() => page.waitForTimeout(1500));
        yield* quit(window);
        const again = yield* openApp(yield* BuiltApp, {
          userData,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        yield* promise(() => conversation(again, a).field.waitFor());
        const shape = yield* settled(shapeOf(conversation(again, a).field), (text) => text !== "");
        expect(shape).toBe(before);
        console.warn("RUN restart with chips:", Bun.inspect(shape));
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "shows the chip of one view in the other view of the session, and each view's own chips together",
    () =>
      Effect.gen(function* () {
        const { window, field, problems } = yield* opened();
        const { page } = window;
        const pick = (query: string) =>
          Effect.gen(function* () {
            yield* promise(() => page.keyboard.type(query));
            yield* explained(
              window,
              problems,
              settled(listOf(window), (l) => l.options.length > 0),
            );
            yield* promise(() => page.keyboard.press("Enter"));
          });
        yield* promise(() => field.click());
        yield* pick("@kelp");
        yield* settled(shapeOf(field), (text) => text === "[kelp-notes] ");
        yield* newSpace(window);
        yield* pickSidebar(window, "Sessions");
        const second = page.locator('[data-message-field][aria-label="Message"]:visible');
        yield* promise(async () => {
          await sessionRow(window, a).click();
          await second.waitFor();
        });
        yield* settled(shapeOf(second), (text) => text === "[kelp-notes] ");
        yield* promise(() => second.click());
        yield* pick("@harbor-r");
        yield* settled(shapeOf(second), (text) => text === "[kelp-notes] [harbor-review] ");
        yield* promise(() => spaceTitled(page, "Space 1").click());
        yield* promise(() => field.waitFor());
        const first = yield* settled(
          shapeOf(field),
          (text) => text === "[kelp-notes] [harbor-review] ",
        );
        expect(first).toBe("[kelp-notes] [harbor-review] ");
        console.warn("RUN two views:", Bun.inspect(first));
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "sends an Enter that waited a second for a slow answer to its own session once, and sends nothing when the field goes to another session within that second",
    () =>
      Effect.gen(function* () {
        const { home, window, field } = yield* opened();
        const { page } = window;
        // A reload right after a change of tab can bring back the tab from before (#833), so the layout with a is stored first.
        yield* settled(storedLayout(window), (layout) => layout?.includes(a) === true);
        yield* slowPico(window, 700);
        yield* promise(() => field.waitFor());
        yield* promise(() => sessionRow(window, b).waitFor());

        yield* promise(() => field.click());
        yield* promise(() => page.keyboard.type("@kelp"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(inputsOf(home.home, a), (all) => all.length === 1, "20 seconds");
        yield* settled(shapeOf(field), (text) => text === "");
        expect(yield* inputsOf(home.home, a)).toStrictEqual(["@kelp +0"]);

        // The page itself leaves for b 50 ms after the Enter, so that no slow runner can make it late.
        yield* promise(() => field.click());
        yield* promise(() => page.keyboard.type("@kelp"));
        yield* promise(() =>
          page.evaluate((row) => {
            addEventListener(
              "keydown",
              (event) => {
                if (event.key === "Enter")
                  setTimeout(() => document.querySelector<HTMLElement>(row)?.click(), 50);
              },
              { once: true },
            );
          }, `[data-testid="workspaces-ui/session-opener"][data-session="${b}"]`),
        );
        yield* promise(() => page.keyboard.press("Enter"));
        yield* promise(() => conversation(window, b).field.waitFor());
        yield* promise(() => page.waitForTimeout(3000));
        yield* promise(() => sessionRow(window, a).click());
        yield* settled(shapeOf(field), (text) => text === "@kelp");
        expect(yield* inputsOf(home.home, a)).toStrictEqual(["@kelp +0"]);
        expect(yield* inputsOf(home.home, b)).toStrictEqual([]);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "keeps the list usable when pico stops and starts again while it is open",
    () =>
      Effect.gen(function* () {
        const { home, daemon, window, field, problems } = yield* opened();
        const { page } = window;
        yield* promise(() => field.click());
        yield* promise(() => page.keyboard.type("@"));
        yield* explained(
          window,
          problems,
          settled(listOf(window), (l) => l.options.length > 0),
        );
        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        yield* promise(() => page.keyboard.type("k"));
        const away = yield* settled(listOf(window), (l) => l.text !== null);
        yield* startDaemon(home);
        yield* settled(statusOf(window), (status) => status === "Connected");
        yield* promise(() => page.keyboard.type("e"));
        yield* explained(
          window,
          problems,
          settled(listOf(window), (l) => l.options.includes("kelp-notes")),
        );
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(shapeOf(field), (text) => text === "[kelp-notes] ");
        console.warn(
          "RUN daemon stop and start with the list open: while away the list showed",
          Bun.inspect(away.text),
        );
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "picks a file and a folder with the keys alone and sends their absolute paths",
    () =>
      Effect.gen(function* () {
        const { home, window, field, problems } = yield* opened("", undefined, [
          "plan.md",
          "quartz/index.md",
        ]);
        const { page } = window;
        const press = (key: string) => promise(() => page.keyboard.press(key));
        yield* promise(() => field.click());
        yield* promise(() => page.keyboard.type("@plan"));
        yield* explained(
          window,
          problems,
          settled(listOf(window), (l) => l.options.includes("plan.md")),
        );
        yield* press("ArrowDown");
        yield* press("ArrowUp");
        yield* press("Enter");
        yield* promise(() => page.keyboard.type("@quartz"));
        yield* explained(
          window,
          problems,
          settled(listOf(window), (l) => l.options.includes("quartz")),
        );
        yield* press("Tab");
        yield* settled(shapeOf(field), (text) => text === "[plan.md] [quartz] ");
        yield* promise(() => page.keyboard.type("read"));
        yield* press("Enter");
        const [sent] = yield* settled(inputsOf(home.home, a), (all) => all.length === 1);
        expect(sent).toContain(`id=${encodeURIComponent(`${work(home.dir)}/plan.md`)}`);
        expect(sent).toContain(`id=${encodeURIComponent(`${work(home.dir)}/quartz`)}`);
        yield* closed(window);
        console.warn("RUN files by keys: sent", Bun.inspect(sent));
      }).pipe(Effect.scoped),
    240_000,
  );
});
