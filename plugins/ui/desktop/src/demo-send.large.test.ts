import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { writeFileSync } from "node:fs";
import { vi } from "vitest";
import { BuiltApp } from "../test/electron.ts";
import { promise, resizedTo, settled } from "../test/layout-window.ts";
import { look, long, open, railHome, tick } from "../test/message-rail.ts";
import { FirstParty } from "../test/pico.ts";

vi.setConfig({ testTimeout: 300_000 });
const dir = process.env["JTL_SHOTS"] ?? "";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("demo", (it) => {
  it.effect("shoots", () =>
    Effect.gen(function* () {
      const { window, page } = yield* railHome();
      yield* open(window, long);
      yield* resizedTo(window, 1100, 760);
      yield* settled(look(page), (now) => now.ticks === 35, "60 seconds");
      yield* Effect.sleep("800 millis");
      const area = page.locator('section[aria-label^="Session "]');
      const state = () =>
        page.evaluate(() => {
          const b = document.querySelector("[data-latest]");
          const s = document.querySelector('[aria-label="Conversation"]');
          return {
            op: b === null ? -1 : Number(getComputedStyle(b).opacity),
            top: s?.scrollTop ?? NaN,
          };
        });
      yield* promise(() => page.emulateMedia({ colorScheme: "light" }));
      yield* promise(() => page.mouse.move(40, 40));
      yield* promise(() => tick(page, 1).evaluate((e: HTMLElement) => e.click()));
      yield* settled(promise(state), (s) => s.op === 1 && s.top < -2000);
      yield* Effect.sleep("2500 millis");
      yield* promise(() => area.screenshot({ path: `${dir}/send-1-before.png` }));
      const cdp = yield* promise(() => page.context().newCDPSession(page));
      const frames: Array<{ t: number; file: string }> = [];
      let n = 0;
      cdp.on(
        "Page.screencastFrame",
        (f: { data: string; metadata: { timestamp: number }; sessionId: number }) => {
          const file = `${dir}/frames/f${String(n++).padStart(4, "0")}.jpg`;
          writeFileSync(file, Buffer.from(f.data, "base64"));
          frames.push({ t: f.metadata.timestamp, file });
          void cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId });
        },
      );
      yield* promise(() =>
        cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, everyNthFrame: 1 }),
      );
      yield* Effect.sleep("800 millis");
      yield* promise(() => page.getByRole("textbox", { name: "Message" }).click());
      yield* promise(() =>
        page.getByRole("textbox", { name: "Message" }).pressSequentially("Thanks, that covers it", { delay: 30 }),
      );
      yield* Effect.sleep("500 millis");
      yield* promise(() => page.keyboard.press("Enter"));
      yield* Effect.sleep("3000 millis");
      yield* promise(() => cdp.send("Page.stopScreencast"));
      writeFileSync(
        `${dir}/frames/list.txt`,
        frames
          .map(
            (f, i) =>
              `file '${f.file}'\nduration ${((frames[i + 1]?.t ?? f.t + 0.05) - f.t).toFixed(4)}`,
          )
          .join("\n") + "\n",
      );
      yield* promise(() => area.screenshot({ path: `${dir}/send-2-after.png` }));
    }),
  );
});
