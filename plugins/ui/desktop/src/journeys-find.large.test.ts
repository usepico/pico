import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { drawn, quarters } from "@usepico/images/testing";
import { attach } from "../test/drafts.ts";
import { BuiltApp } from "../test/electron.ts";
import { historyOf } from "../test/history-page-home.ts";
import { search, titlesAre } from "../test/history-page-window.ts";
import { watchMarks, standing, typeInBox } from "../test/history-home.ts";
import {
  conversationOf,
  fieldIn,
  homeWithSession,
  model,
  nothingFailed,
  openHistoryPage,
  openWindow,
  shownAlerts,
  talk,
} from "../test/journeys.ts";
import { mod, press } from "../test/keys-home.ts";
import { promise, sessionRow, settled } from "../test/layout-window.ts";
import { optionLabeled } from "../test/mention-options.ts";
import { boxOf, rowsOf } from "../test/palette-home.ts";
import { FirstParty } from "../test/pico.ts";

const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const s2 = "01KDVDNA006WS0A7AS7VS1T4S2";

const Request = Schema.Struct({
  messages: Schema.Array(
    Schema.Struct({
      role: Schema.String,
      content: Schema.Union([
        Schema.String,
        Schema.Array(
          Schema.Struct({
            type: Schema.String,
            text: Schema.optional(Schema.String),
            source: Schema.optional(Schema.Struct({ data: Schema.Uint8ArrayFromBase64 })),
          }),
        ),
      ]),
    }),
  ),
});

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.firstOpen), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("journeys through pico with every first-party plugin on, finding and sending", (it) => {
  it.effect(
    "a message with a mention and an image: both are picked in the field, sent, shown in the message, and the model's request holds the file's path and the picture",
    () =>
      Effect.gen(function* () {
        const { home, script, project } = yield* homeWithSession(s1);
        yield* Effect.promise(() => Bun.write(`${project}/harbor-plan.md`, "the plan\n"));
        const window = yield* openWindow(home.home);
        const { page } = window;
        yield* promise(() => sessionRow(window, s1).click());
        const section = conversationOf(window, s1);
        const field = fieldIn(section);
        yield* promise(() => field.click());
        yield* promise(() => page.keyboard.type("@harbor-pl"));
        const option = optionLabeled(page, "harbor-plan.md");
        yield* promise(() => option.click());
        yield* attach(window, "shelf.png", yield* drawn(quarters(640, 400)));
        yield* promise(() => page.keyboard.type("check both"));
        yield* promise(() => page.keyboard.press("Enter"));

        const bubble = section.getByLabel("User", { exact: true });
        const chips = section.getByTestId("conversation-ui/user-bubble");
        yield* promise(() =>
          chips.getByTestId("composer-ui/chip").filter({ hasText: "harbor-plan.md" }).waitFor(),
        );
        yield* promise(() => bubble.locator("img").waitFor({ timeout: 30_000 }));
        yield* promise(() => section.getByText("Reply to:").waitFor({ timeout: 30_000 }));

        const { messages } = yield* Schema.decodeUnknownEffect(Request)(
          home.requests.at(-1)?.body,
        ).pipe(Effect.orDie);
        const content = messages.findLast(({ role }) => role === "user")?.content ?? [];
        expect(typeof content).toBe("object");
        const parts = typeof content === "string" ? [] : content;
        expect(parts.map(({ text }) => text ?? "").join("")).toContain(`${project}/harbor-plan.md`);
        const picture = parts.find(({ source }) => source !== undefined)?.source;
        expect(picture).toBeDefined();
        const { width, height } = yield* promise(() =>
          new Bun.Image(picture?.data ?? new Uint8Array()).metadata(),
        );
        expect([width, height]).toStrictEqual([640, 400]);
        yield* nothingFailed(script, window);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "finding things: Mod+K finds a session by its title, and History finds a message by its text and opens the conversation at that message",
    () =>
      Effect.gen(function* () {
        const { home, script } = yield* homeWithSession(s1);
        yield* script("pico/loop/create", {
          id: s2,
          cwd: `${home.dir}/demo`,
          model,
        });
        yield* talk(script, s1, [
          "Moorings audit",
          "The kelpwort line frays near the second cleat.",
          ...Array.from(
            { length: 14 },
            (_, at) => `Tide note ${at}. ${"Water rises and falls. ".repeat(20)}`,
          ),
        ]);
        yield* talk(script, s2, ["Lamp oil order"]);
        const window = yield* openWindow(home.home);
        const { page } = window;
        yield* settled(
          promise(() => sessionRow(window, s1).count()),
          (count) => count === 1,
          "30 seconds",
        );
        yield* watchMarks(window);

        yield* press(window, mod("k"));
        yield* promise(() => boxOf(window).waitFor());
        yield* typeInBox(window, "Moorings");
        const found = yield* settled(rowsOf(window), (groups) =>
          groups.some(({ rows }) => rows.some(({ text }) => text.includes("Moorings audit"))),
        );
        expect(
          found
            .flatMap(({ rows }) => rows.map(({ text }) => text))
            .some((text) => text.includes("Lamp oil")),
        ).toBe(false);
        yield* promise(() =>
          boxOf(window)
            .getByRole("group", { name: "Sessions", exact: true })
            .getByTestId("palette-ui/option")
            .filter({ hasText: "Moorings audit" })
            .click(),
        );
        yield* promise(() => conversationOf(window, s1).waitFor());
        yield* promise(() => boxOf(window).waitFor({ state: "hidden" }));

        yield* openHistoryPage(window);
        yield* search(window, "kelpwort");
        yield* titlesAre(window, ["Moorings audit"]);
        expect(yield* shownAlerts(window)).toStrictEqual([]);
        const notes = yield* promise(() => historyOf(window).getByRole("status").allInnerTexts());
        expect(notes.filter((note) => note.includes("could not"))).toStrictEqual([]);
        yield* promise(() =>
          page.getByTestId("history-ui/open").filter({ hasText: "Moorings audit" }).click(),
        );
        const there = yield* settled(
          standing(window, s1, "kelpwort"),
          (now) => now !== null && now.visible,
          "30 seconds",
        );
        expect(there?.visible).toBe(true);
        yield* nothingFailed(script, window);
      }).pipe(Effect.scoped),
    240_000,
  );
});
