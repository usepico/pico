import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, quit } from "../test/electron.ts";
import { titlesOf } from "../test/history-page-home.ts";
import { search, titlesAre } from "../test/history-page-window.ts";
import {
  conversationOf,
  fieldIn,
  homeWithSession,
  model,
  nothingFailed,
  openHistoryPage,
  openWindow,
  quiet,
  shownAlerts,
  talk,
  textOf,
} from "../test/journeys.ts";
import { mod, press } from "../test/keys-home.ts";
import {
  fieldValue,
  openFromMenu,
  panels,
  promise,
  sessionRow,
  settled,
  tabIn,
} from "../test/layout-window.ts";
import { fieldOf } from "../test/settings-fields.ts";
import { newPage } from "../test/new-session.ts";
import { boxOf, rowsOf } from "../test/palette-home.ts";
import { FirstParty, replyTo, scriptOn, startDaemon } from "../test/pico.ts";
import { typeInBox } from "../test/history-home.ts";
import { backgroundIsOneOf } from "../test/theme-window.ts";

const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";

const solarized = ["#fdf6e3", "#002b36"];

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.firstOpen), {
  excludeTestServices: true,
  timeout: "5 minutes",
})(
  "journeys through pico with every first-party plugin on, restarting and changing one's mind",
  (it) => {
    it.effect(
      "restart: two tabs, a draft and a changed theme survive pico and the window quitting and starting again, and a message can be sent",
      () =>
        Effect.gen(function* () {
          const { home, daemon, script } = yield* homeWithSession(s1);
          yield* talk(script, s1, ["Anchor chain check"]);
          const userData = yield* tempDir;
          const first = yield* openWindow(home.home, userData);
          const { page } = first;
          yield* promise(() => sessionRow(first, s1).click());
          yield* promise(() => conversationOf(first, s1).waitFor());
          yield* openFromMenu(first, "New session", "command");
          yield* openFromMenu(first, "Settings");
          const theme = fieldOf(page, "pico/theme-ui/theme");
          yield* promise(() => theme.waitFor());
          yield* promise(() => theme.selectOption({ label: "Solarized" }));
          yield* promise(() => fieldOf(page, "bar:main").click());
          yield* backgroundIsOneOf(first, solarized);
          yield* promise(() => tabIn(first, "New session").click());
          yield* promise(() => newPage(first).field.fill("half a thought"));
          yield* promise(() =>
            page
              .getByTestId("workspaces-ui/session-row")
              .filter({ hasText: "half a thought" })
              .waitFor(),
          );
          const opened = ["Anchor chain check", "half a thought *"];
          expect((yield* panels(first)).flat()).toStrictEqual(expect.arrayContaining(opened));
          yield* quiet(script, first);
          yield* quit(first);
          yield* daemon.stop;

          yield* startDaemon(home);
          const again = yield* scriptOn(home.home);
          const second = yield* openWindow(home.home, userData);
          yield* settled(panels(second), (shown) =>
            opened.every((tab) => shown.flat().includes(tab)),
          );
          yield* settled(fieldValue(newPage(second).field), (text) => text === "half a thought");
          yield* backgroundIsOneOf(second, solarized);

          yield* promise(() => sessionRow(second, s1).click());
          const section = conversationOf(second, s1);
          yield* promise(() =>
            section.getByText(replyTo("Anchor chain check")).waitFor({ timeout: 30_000 }),
          );
          yield* promise(() => fieldIn(section).fill("Still there?"));
          yield* promise(() => second.page.keyboard.press("Enter"));
          yield* promise(() =>
            section.getByText(replyTo("Still there?")).waitFor({ timeout: 30_000 }),
          );
          expect(yield* textOf(home.requests.at(-1)?.body)).toContain("Anchor chain check");
          yield* nothingFailed(again, second);
        }).pipe(Effect.scoped),
      240_000,
    );

    it.effect(
      "change of mind: an earlier message is edited and sent again, then the session is deleted and is gone from the sidebar, History and Mod+K",
      () =>
        Effect.gen(function* () {
          const { home, script, project } = yield* homeWithSession(s1);
          const s2 = "01KDVDNA006WS0A7AS7VS1T4S2";
          yield* script("pico/loop/create", { id: s2, cwd: project, model });
          yield* talk(script, s1, ["alpha note", "beta note"]);
          yield* talk(script, s2, ["alpha control"]);
          const window = yield* openWindow(home.home);
          const { page } = window;
          yield* promise(() => sessionRow(window, s1).click());
          const section = conversationOf(window, s1);
          const row = (text: string) =>
            section
              .getByTestId("conversation-ui/row")
              .and(page.locator('[data-type="pico/conversation-ui/user"]'))
              .filter({ hasText: text });
          yield* promise(() => row("beta note").waitFor());
          yield* promise(() => row("beta note").hover());
          yield* promise(() => row("beta note").getByTestId("rewind-ui/edit").click());
          const field = fieldIn(section);
          yield* settled(fieldValue(field), (text) => text.trim() === "beta note");
          yield* promise(() => page.keyboard.press("ControlOrMeta+A"));
          yield* promise(() => page.keyboard.type("gamma note"));
          yield* promise(() => page.keyboard.press("Enter"));
          yield* promise(() =>
            section.getByText(replyTo("gamma note")).waitFor({ timeout: 30_000 }),
          );
          yield* promise(() => row("beta note").waitFor({ state: "detached" }));
          expect(yield* promise(() => section.getByText(replyTo("beta note")).count())).toBe(0);
          expect(yield* promise(() => row("alpha note").count())).toBe(1);
          const asked = yield* textOf(home.requests.at(-1)?.body);
          expect(asked).toContain("alpha note");
          expect(asked).toContain("gamma note");
          expect(asked).not.toContain("beta note");

          const opener = page
            .getByTestId("workspaces-ui/session-opener")
            .and(page.locator(`[data-session="${s1}"]`));
          const inBox = Effect.gen(function* () {
            yield* press(window, mod("k"));
            yield* promise(() => boxOf(window).waitFor());
            yield* typeInBox(window, "alpha");
            const groups = yield* settled(rowsOf(window), (shown) =>
              shown.some(({ rows }) => rows.some(({ text }) => text.includes("alpha control"))),
            );
            yield* press(window, "Escape");
            yield* promise(() => boxOf(window).waitFor({ state: "hidden" }));
            return groups.flatMap(({ rows }) => rows.map(({ text }) => text));
          });
          expect((yield* inBox).some((text) => text.includes("alpha note"))).toBe(true);
          yield* openHistoryPage(window);
          yield* search(window, "alpha");
          yield* settled(titlesOf(window), (titles) => titles.includes("alpha note"));
          expect(yield* promise(() => opener.count())).toBe(1);

          yield* script("pico/loop/archive", { session: s1, archived: true });
          yield* script("pico/loop/delete", { session: s1 });
          yield* settled(
            promise(() => opener.count()),
            (count) => count === 0,
            "30 seconds",
          );
          yield* search(window, "alph");
          yield* titlesAre(window, ["alpha control"]);
          expect(yield* shownAlerts(window)).toStrictEqual([]);
          yield* settled(inBox, (texts) => !texts.some((text) => text.includes("alpha note")));
          yield* nothingFailed(script, window);
        }).pipe(Effect.scoped),
      240_000,
    );
  },
);
