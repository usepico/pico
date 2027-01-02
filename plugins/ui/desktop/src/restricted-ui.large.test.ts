import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { tempDir } from "@usepico/kernel/testing";
import { writeFile } from "@usepico/ui-page/testing";
import { BuiltApp } from "../test/electron.ts";
import { launch, promise } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";

const clash = 'tool "read" is in both pico/files-tools and me/notes';
const failure = (lines: ReadonlyArray<string>) => ({
  restricted: false,
  at: "2027-01-01T00:00:00.000Z",
  ended: "exited with code 79 before it was ready",
  code: 79,
  problems: lines,
});

const restrictedHome = (problems: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith();
    const daemon = yield* startDaemon(home, [failure(problems)]);
    return { home, daemon };
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "4 minutes",
})("the window of a restricted pico", (it) => {
  it.effect(
    "opens the card by itself with the failures in full, keeps the Restricted button once it is closed, also after a reload and in a window opened again, and shows why Restart pico refused while pico.toml is broken",
    () =>
      Effect.gen(function* () {
        const { home } = yield* restrictedHome([clash]);
        const userData = yield* tempDir;
        const window = yield* launch(home.home, userData);
        const { page } = window;
        const card = page.getByTestId("restricted-ui/card");
        const button = page.getByTestId("restricted-ui/button");
        yield* promise(() => card.waitFor());
        expect(
          yield* promise(() => page.getByTestId("restricted-ui/failures").innerText()),
        ).toContain(clash);

        yield* writeFile(`${home.home}/user/pico.toml`, '[plugins."@usepico/ui"\n');
        yield* promise(() => page.getByRole("button", { name: "Restart pico" }).click());
        const refusal = page.getByTestId("restricted-ui/refusal");
        yield* promise(() => refusal.waitFor());
        expect(yield* promise(() => refusal.innerText())).toMatch(
          /pico\.toml: .*at line 1, column \d+\. pico keeps running\./u,
        );
        expect(
          yield* promise(() => page.getByRole("button", { name: "Restart pico" }).isEnabled()),
        ).toBe(true);

        yield* promise(() => button.click());
        yield* promise(() => card.waitFor({ state: "detached" }));
        yield* Effect.sleep("1 second");
        yield* promise(() => page.reload());
        yield* promise(() => button.waitFor());
        yield* Effect.sleep("3 seconds");
        expect(yield* promise(() => card.count())).toBe(0);

        yield* promise(() => window.app.close());
        const again = yield* launch(home.home, userData);
        yield* promise(() => again.page.getByTestId("restricted-ui/button").waitFor());
        yield* Effect.sleep("3 seconds");
        expect(yield* promise(() => again.page.getByTestId("restricted-ui/card").count())).toBe(0);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "starts one session when Ask pico to fix it is pressed twice, whose first message to the model holds the failures, and shows that session",
    () =>
      Effect.gen(function* () {
        const { home } = yield* restrictedHome([clash]);
        const window = yield* launch(home.home, yield* tempDir);
        const { page } = window;
        yield* promise(() => page.getByTestId("restricted-ui/card").waitFor());
        yield* promise(() => page.getByTestId("restricted-ui/button").click());
        yield* promise(async () => {
          await page.getByRole("button", { name: "New session" }).first().click();
          const picker = page.getByRole("button", { name: /^(?:Model: |Select model)/u });
          await picker.waitFor();
          if (!(await picker.innerText()).startsWith("Select model")) return;
          await picker.click();
          await page.getByRole("combobox", { name: "Search models" }).fill("sonnet-5");
          await page.keyboard.press("ArrowRight");
          await page.keyboard.press("ArrowLeft");
          await page.keyboard.press("Enter");
          await page.getByRole("dialog", { name: "Model" }).waitFor({ state: "detached" });
        });
        yield* promise(() => page.getByTestId("restricted-ui/button").click());
        yield* promise(() =>
          page.evaluate(() => {
            const ask = [...document.querySelectorAll("button")].find(
              (each) => each.textContent === "Ask pico to fix it",
            );
            ask?.click();
            ask?.click();
          }),
        );
        yield* promise(() => page.getByTestId("restricted-ui/card").waitFor({ state: "detached" }));
        for (let tries = 0; tries < 100 && home.requests.length < 1; tries += 1)
          yield* Effect.sleep("200 millis");
        yield* Effect.sleep("2 seconds");
        expect(home.requests).toHaveLength(1);
        expect(
          yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(home.requests[0]),
        ).toContain(clash.replaceAll('"', '\\"'));
        const script = yield* scriptOn(home.home);
        expect(yield* script("pico/transcript/list", {})).toHaveLength(1);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "keeps the text in the new session's field and says why when no model is chosen",
    () =>
      Effect.gen(function* () {
        const { home } = yield* restrictedHome([clash]);
        const { page } = yield* launch(home.home, yield* tempDir);
        yield* promise(() => page.getByRole("button", { name: "Ask pico to fix it" }).click());
        const note = page.getByTestId("restricted-ui/note");
        yield* promise(() => note.filter({ hasText: "Not sent" }).waitFor());
        expect(
          yield* promise(() =>
            page
              .getByRole("textbox", { name: /message/iu })
              .first()
              .innerText(),
          ),
        ).toContain(clash);
        expect(home.requests).toHaveLength(0);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "keeps the buttons in reach with a failure of 200 lines in a narrow window",
    () =>
      Effect.gen(function* () {
        const lines = Array.from({ length: 200 }, (_, n) => `failure line ${n + 1}`);
        const { home } = yield* restrictedHome(lines);
        const window = yield* launch(home.home, yield* tempDir);
        const { page } = window;
        yield* promise(() => page.getByTestId("restricted-ui/card").waitFor());
        yield* promise(() =>
          window.app.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows()[0]?.setSize(420, 520),
          ),
        );
        yield* Effect.sleep("1 second");
        const inside = yield* promise(() =>
          Promise.all(
            ["Copy details", "Restart pico", "Ask pico to fix it"].map(async (name) => {
              const box = await page.getByRole("button", { name }).boundingBox();
              const size = await page.evaluate(() => [innerWidth, innerHeight] as const);
              return (
                box !== null &&
                box.x >= 0 &&
                box.y >= 0 &&
                box.x + box.width <= size[0] &&
                box.y + box.height <= size[1]
              );
            }),
          ),
        );
        expect(inside).toStrictEqual([true, true, true]);
        const scrolls = yield* promise(() =>
          page
            .getByTestId("restricted-ui/failures")
            .evaluate((element) => element.scrollHeight > element.clientHeight),
        );
        expect(scrolls).toBe(true);
      }).pipe(Effect.scoped),
    240_000,
  );
});
