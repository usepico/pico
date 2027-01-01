import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { vi } from "vitest";
import { drawn, quarters } from "@usepico/images/testing";
import { BuiltApp } from "../test/electron.ts";
import { enabled, opened, pause, rowShape, s1 } from "../test/composer-row.ts";
import { promise, settled, statusOf } from "../test/layout-window.ts";
import { meRowLive, rowSide } from "../test/row-live-plugin.ts";
import { FirstParty, startDaemon } from "../test/pico.ts";

vi.setConfig({ testTimeout: 300_000 });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "6 minutes",
})("the composer's row while a plugin changes it", (it) => {
  it.effect(
    "keeps a composition in the message field, its focus and an open @ list while a hooks Stream adds, moves and drops items and the composition is committed",
    () =>
      Effect.gen(function* () {
        const { home, page, script, project } = yield* opened("", {}, [s1], {
          "row-live": meRowLive,
        });
        yield* promise(() => Bun.write(`${project}/write-notes.md`, "notes\n"));
        const field = page.getByRole("textbox", { name: "Message" });
        const cdp = yield* promise(() => page.context().newCDPSession(page));
        const state = () =>
          promise(async () => ({
            ...(await page.evaluate(() => {
              const element = document.querySelector("[data-message-field]");
              return {
                text: element?.textContent,
                focused: document.activeElement === element,
                anchor: getSelection()?.anchorOffset,
              };
            })),
          }));
        const change = (
          side: string,
          until: (found: Awaited<ReturnType<typeof rowShape>>) => boolean,
        ) =>
          Effect.gen(function* () {
            yield* script("pico/settings/save", { set: { [rowSide]: side }, reset: [] });
            yield* settled(
              promise(() => rowShape(page)),
              until,
            );
          });
        const sides = [
          ["added", (row: Awaited<ReturnType<typeof rowShape>>) => row.extra],
          ["moved", (row: Awaited<ReturnType<typeof rowShape>>) => !row.sendAtEnd],
          ["dropped", (row: Awaited<ReturnType<typeof rowShape>>) => !row.attach],
          [
            "normal",
            (row: Awaited<ReturnType<typeof rowShape>>) =>
              row.attach && !row.extra && row.sendAtEnd,
          ],
        ] as const;
        yield* promise(() => field.click());
        yield* promise(() => page.keyboard.type("A"));
        yield* promise(() =>
          cdp.send("Input.imeSetComposition", { text: "你", selectionStart: 1, selectionEnd: 1 }),
        );
        for (const [side, until] of sides) {
          yield* change(side, until);
          const during = yield* state();
          expect({ side, focused: during.focused }).toStrictEqual({ side, focused: true });
        }
        yield* promise(() => cdp.send("Input.insertText", { text: "你" }));
        expect(yield* state()).toMatchObject({ text: "A你", focused: true });
        expect(home.requests.length).toBe(0);
        yield* promise(() => field.fill("@write"));
        const list = page.getByRole("listbox", { name: "Suggestions" });
        yield* promise(() => list.waitFor({ state: "visible", timeout: 30_000 }));
        const shown = yield* promise(() => list.innerText());
        yield* promise(() =>
          cdp.send("Input.imeSetComposition", { text: "你", selectionStart: 1, selectionEnd: 1 }),
        );
        for (const [side, until] of sides) {
          yield* change(side, until);
          expect({ side, list: yield* promise(() => list.innerText()) }).toStrictEqual({
            side,
            list: shown,
          });
          expect((yield* state()).focused).toBe(true);
        }
        yield* promise(() => cdp.send("Input.insertText", { text: "你" }));
        expect((yield* state()).text).toBe("@write你");
        expect(home.requests.length).toBe(0);
      }),
    240_000,
  );

  it.effect(
    "brings pico's row back with the text, the chip and the image of the draft when the example plugin is turned off, and the example's row when it is turned on again",
    () =>
      Effect.gen(function* () {
        const on = enabled("row-ui");
        const off = '[plugins."@acme/row-ui"]\nenabled = false\n';
        const { home, page, window, project, daemon } = yield* opened(on);
        yield* promise(() => Bun.write(`${project}/write-notes.md`, "notes\n"));
        const field = page.getByRole("textbox", { name: "Message" });
        yield* promise(() => field.click());
        yield* promise(() => page.keyboard.type("hello @write"));
        yield* promise(() =>
          page
            .getByTestId("composer-ui/option")
            .filter({ hasText: "write-notes" })
            .waitFor({ timeout: 30_000 }),
        );
        yield* promise(() => page.keyboard.press("Enter"));
        const buffer = Buffer.from(yield* drawn(quarters(40, 40)));
        yield* promise(() =>
          page
            .locator("label")
            .filter({ hasText: "Attach" })
            .locator("input[type=file]")
            .setInputFiles({ name: "one.png", mimeType: "image/png", buffer }),
        );
        yield* promise(() => page.getByTestId("composer-ui/attached-image").waitFor());
        const draft = () =>
          promise(() =>
            page.evaluate(() => ({
              text: document.querySelector("[data-message-field]")?.textContent,
              chips: document.querySelectorAll("[data-message-field] [data-mention]").length,
              images: document.querySelectorAll('[aria-label="Attached images"] img').length,
              example: document.querySelectorAll('[data-row-ui="send"]').length,
              own: document.querySelectorAll('input[aria-label="Attach images"]').length,
            })),
          );
        yield* pause(page, 1_000);
        const before = yield* draft();
        expect(before).toMatchObject({ chips: 1, images: 1, example: 1 });
        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        yield* promise(() => Bun.write(`${home.home}/user/pico.toml`, off));
        const second = yield* startDaemon(home);
        yield* promise(() =>
          page.locator('[data-row-ui="send"]').waitFor({ state: "detached", timeout: 60_000 }),
        );
        expect(
          yield* settled(draft(), (found) => found.text !== undefined && found.images > 0),
        ).toStrictEqual({ ...before, example: 0, own: 1 });
        yield* second.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        yield* promise(() => Bun.write(`${home.home}/user/pico.toml`, on));
        yield* startDaemon(home);
        yield* promise(() => page.locator('[data-row-ui="send"]').waitFor({ timeout: 60_000 }));
        expect(
          yield* settled(draft(), (found) => found.text !== undefined && found.images > 0),
        ).toStrictEqual(before);
      }),
    300_000,
  );
});
