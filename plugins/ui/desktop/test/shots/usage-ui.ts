import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type { PluginShots, Scene } from "./define.ts";

const popupSelector = '[role="dialog"][aria-label="Usage"]';
const session = "01KDVDNA006WS0A7AS7VS1T7X1";
const model = { provider: "anthropic", model: "claude-fable-5" };

const usage = (input: number, cacheRead: number, cacheWrite: number, output: number) => ({
  input,
  cacheRead,
  cacheWrite,
  output,
  cost: 0.03,
});

const write = (scene: Scene, entries: ReadonlyArray<Schema.Json>) =>
  scene.call("pico/transcript/write", { session, entries } as never);

export const usageUi: PluginShots = {
  plugin: "usage-ui",
  prepare: (scene) =>
    Effect.gen(function* () {
      yield* scene.create(session);
      yield* write(scene, [
        {
          kind: "input",
          key: "01KDVDNAZ9GMVY4WD7SY5WX001",
          data: { from: "pico/server", text: "Fix the invoice rounding" },
        },
        { kind: "run-start", data: {} },
      ]);
      const steps: ReadonlyArray<
        readonly [ReadonlyArray<Schema.Json>, ReturnType<typeof usage>, number]
      > = [
        [
          [
            { type: "text", text: "I will read the billing module first." },
            { type: "call", id: "c1", name: "bash", input: { command: "ls" } },
          ],
          usage(1200, 52000, 3100, 2900),
          300,
        ],
        [
          [{ type: "call", id: "c2", name: "bash", input: { command: "ls" } }],
          usage(1400, 60000, 3300, 4200),
          420,
        ],
        [
          [{ type: "text", text: "The rounding now uses banker's rounding." }],
          usage(2000, 69000, 3400, 4990),
          480,
        ],
      ];
      for (const [n, [content, used, seconds]] of steps.entries()) {
        const now = yield* Clock.currentTimeMillis;
        yield* write(scene, [
          {
            kind: "model-result",
            data: {
              _tag: "Reply",
              model,
              content,
              stop: "end",
              usage: used,
              seen: 1,
              startedAt: now - seconds * 1000,
            },
          },
          ...(n < 2
            ? [{ kind: "tool-result", data: { call: `c${n + 1}`, failed: false, text: "ok" } }]
            : []),
        ]);
      }
      yield* write(scene, [{ kind: "run-end", data: { _tag: "Done" } }]);
    }),
  shots: [
    {
      name: "panel",
      session,
      act: async (page) => {
        const popup = page.locator(popupSelector);
        const button = page.locator('button[aria-label="Usage"]');
        await button.waitFor();
        for (let tries = 0; tries < 10 && (await popup.count()) === 0; tries += 1) {
          await button.click();
          await page.waitForTimeout(500);
        }
      },
      wait: `${popupSelector}:has-text("Model requests"):has-text("Claude Fable 5")`,
      shoot: [popupSelector],
      margin: 2,
    },
  ],
};
