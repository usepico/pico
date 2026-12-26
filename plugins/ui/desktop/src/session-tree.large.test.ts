import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { drawn, quarters } from "@usepico/images/testing";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import {
  newSpace,
  openFromMenu,
  panels,
  pickSidebar,
  promise,
  settled,
  shownIn,
  sidebarToggle,
  tabIn,
  texts,
} from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const s2 = "01KDVDNA006WS0A7AS7VS1T4S2";
const s3 = "01KDVDNA006WS0A7AS7VS1T4S3";
const s4 = "01KDVDNA006WS0A7AS7VS1T4S4";
const tree = "pico/workspaces-ui/tree";
const phones = "pico/relay-ui/phones";
const conversation = "pico/conversation-ui/conversation";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("a session clicked in the session tree of the desktop window", (it) => {
  it.effect(
    "opens in a tab beside the sidebar that offers the tree, then in the place of the last conversation, whose draft and image are there again after a click back, whichever tab has focus, and takes no other tab's place, the tree's own in a Panel included",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const { id: workspace } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [home.dir],
        })) as { readonly id: string };
        for (const session of [s1, s2]) {
          yield* script("pico/loop/create", { id: session, cwd: home.dir, model });
          yield* script("pico/workspaces/open", { workspace, session });
        }
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        const conversationOf = (session: string) =>
          window.page.locator(`section[aria-label="Session ${session}"]`);
        const clicked = (session: string) =>
          promise(async () => {
            await window.page
              .getByRole("navigation", { name: "Sessions" })
              .getByRole("button", { name: session })
              .click();
            await conversationOf(session).waitFor();
          });

        yield* promise(() => sidebarToggle(window).click());
        expect(yield* texts(window.page.getByRole("menuitemradio"))).toStrictEqual([tree]);
        yield* promise(() => window.page.keyboard.press("Escape"));
        yield* pickSidebar(window, tree);
        yield* openFromMenu(window, 0, phones);
        yield* clicked(s1);
        expect(yield* panels(window)).toStrictEqual([[phones, `${conversation} *`]]);
        const field = conversationOf(s1).getByRole("textbox", { name: "Message" });
        const image = conversationOf(s1).getByLabel("Attached images").locator("img");
        const png = yield* drawn(quarters(640, 400));
        yield* promise(async () => {
          await field.fill("why is the shelf crooked?");
          await conversationOf(s1)
            .getByLabel("Attach images", { exact: true })
            .setInputFiles({ name: "shelf.png", mimeType: "image/png", buffer: Buffer.from(png) });
          await image.waitFor();
        });
        yield* promise(() => tabIn(window, 0, phones).click());
        yield* settled(panels(window), (all) => all[0]?.[0] === `${phones} *`);
        yield* clicked(s2);
        expect(yield* panels(window)).toStrictEqual([[phones, `${conversation} *`]]);
        expect(yield* promise(() => conversationOf(s1).count())).toBe(0);
        yield* clicked(s1);
        expect(yield* promise(() => field.inputValue())).toBe("why is the shelf crooked?");
        yield* settled(
          promise(() => image.evaluate((shown) => (shown as HTMLImageElement).naturalWidth)),
          (width) => width === 640,
        );

        yield* openFromMenu(window, 0, tree);
        yield* promise(() => sidebarToggle(window).click());
        yield* settled(panels(window), (all) => all[0]?.length === 3);
        yield* clicked(s2);
        expect(yield* panels(window)).toStrictEqual([[phones, `${conversation} *`, tree]]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "opens beside the conversation in use when clicked with Command on a Mac or Control elsewhere, or at Enter with that key, in the other Panel once there are two, keeps every open conversation and what is typed in it, and does nothing at a Mac's Control+click",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const { id: workspace } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [home.dir],
        })) as { readonly id: string };
        for (const session of [s1, s2, s3, s4]) {
          yield* script("pico/loop/create", { id: session, cwd: home.dir, model });
          yield* script("pico/workspaces/open", { workspace, session });
        }
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        const row = (session: string) =>
          window.page
            .getByRole("navigation", { name: "Sessions" })
            .getByRole("button", { name: session });
        const clicked = (
          session: string,
          ...modifiers: ReadonlyArray<"Control" | "ControlOrMeta">
        ) => promise(() => row(session).click({ modifiers: [...modifiers] }));
        // Each Panel's tabs, with the session the active one shows in the place of its title.
        const shown = Effect.gen(function* () {
          const tabs = yield* panels(window);
          return yield* Effect.forEach(tabs, (titles, n) =>
            Effect.gen(function* () {
              if (titles.length === 0) return titles;
              const section = (yield* shownIn(window, n)).locator(
                "section[aria-label^='Session ']",
              );
              const label = yield* promise(async () =>
                (await section.count()) === 0 ? null : section.getAttribute("aria-label"),
              );
              return titles.map((title) =>
                title === `${conversation} *` ? `${label?.slice("Session ".length)} *` : title,
              );
            }),
          );
        });
        const shows = (expected: ReadonlyArray<ReadonlyArray<string>>) =>
          settled(shown, (now) => JSON.stringify(now) === JSON.stringify(expected));

        yield* pickSidebar(window, tree);
        yield* clicked(s1, "ControlOrMeta");
        yield* shows([[`${s1} *`]]);
        const field = window.page
          .locator(`section[aria-label="Session ${s1}"]`)
          .getByRole("textbox", { name: "Message" });
        yield* promise(() => field.fill("why is the shelf"));
        yield* clicked(s2, "ControlOrMeta");
        yield* shows([[`${s1} *`], [`${s2} *`]]);
        yield* promise(() => tabIn(window, 0, conversation).click());
        yield* clicked(s3, "ControlOrMeta");
        yield* shows([[`${s1} *`], [conversation, `${s3} *`]]);
        yield* clicked(s2, "ControlOrMeta");
        yield* shows([[`${s1} *`], [`${s2} *`, conversation]]);
        expect(yield* promise(() => field.inputValue())).toBe("why is the shelf");

        if (process.platform === "darwin") {
          yield* clicked(s4, "Control");
          yield* Effect.sleep("500 millis");
          yield* shows([[`${s1} *`], [`${s2} *`, conversation]]);
        }
        yield* promise(async () => {
          await row(s4).focus();
          await window.page.keyboard.press("ControlOrMeta+Enter");
        });
        yield* shows([
          [conversation, `${s4} *`],
          [`${s2} *`, conversation],
        ]);

        yield* newSpace(window);
        yield* openFromMenu(window, 0, tree);
        yield* clicked(s1);
        yield* shows([[`${tree} *`], [`${s1} *`]]);
        yield* clicked(s2, "ControlOrMeta");
        yield* shows([[`${tree} *`], [conversation, `${s2} *`]]);
      }).pipe(Effect.scoped),
    180_000,
  );
});
