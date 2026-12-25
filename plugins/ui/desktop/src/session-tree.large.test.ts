import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import {
  openFromMenu,
  panels,
  pickSidebar,
  promise,
  settled,
  sidebarMenu,
  sidebarToggle,
  tabIn,
  texts,
} from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const s2 = "01KDVDNA006WS0A7AS7VS1T4S2";
const tree = "pico/workspaces-ui/tree";
const phones = "pico/relay-ui/phones";
const conversation = "pico/conversation-ui/conversation";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("a session clicked in the session tree of the desktop window", (it) => {
  it.effect(
    "opens in a tab beside the sidebar that offers the tree, then in the place of the last conversation, whichever tab has focus, and takes no other tab's place, the tree's own in a Panel included",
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
        yield* promise(() => tabIn(window, 0, phones).click());
        yield* settled(panels(window), (all) => all[0]?.[0] === `${phones} *`);
        yield* clicked(s2);
        expect(yield* panels(window)).toStrictEqual([[phones, `${conversation} *`]]);
        expect(yield* promise(() => conversationOf(s1).count())).toBe(0);

        yield* sidebarMenu(window, "Move to a Panel");
        yield* settled(panels(window), (all) => all[0]?.length === 3);
        yield* clicked(s1);
        expect(yield* panels(window)).toStrictEqual([[phones, `${conversation} *`, tree]]);
      }).pipe(Effect.scoped),
    180_000,
  );
});
