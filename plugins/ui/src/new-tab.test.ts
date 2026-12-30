import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { warningsInto } from "@usepico/kernel/testing";
import { NewTab, UiPlugin } from "@usepico/ui/client";

const placed = (plugin: string, handler: ReturnType<typeof NewTab.on>) => ({ ...handler, plugin });

const newTabWith = (handlers: ReadonlyArray<ReturnType<typeof placed>>) =>
  Effect.gen(function* () {
    const warnings: Array<string> = [];
    const runner = yield* NewTab.runner.pipe(
      Effect.provideService(UiPlugin.Loaded, {
        changes: Stream.make({ handlers, commands: [], sidebars: [], tabs: [] }),
        openers: Stream.never,
      }),
    );
    const [given] = yield* runner(Stream.make(null)).pipe(
      Stream.take(1),
      Stream.runCollect,
      Effect.provide(warningsInto(warnings)),
    );
    return { id: given, warnings };
  });

describe("the new-tab hook", () => {
  it.effect("is pico/ui/new-tab and starts as null, the window's own menu", () =>
    Effect.gen(function* () {
      expect(NewTab.name).toBe("pico/ui/new-tab");
      expect(yield* newTabWith([])).toStrictEqual({ id: null, warnings: [] });
    }),
  );

  it.effect(
    "gives the id the last handler by stage returns, so a user's plugin at a later stage wins",
    () =>
      Effect.gen(function* () {
        const palette = placed(
          "pico/palette-ui",
          NewTab.on("extend", () => "pico/palette-ui/box"),
        );
        const mine = placed(
          "acme/mine",
          NewTab.on("final", () => "acme/mine/box"),
        );
        const none = placed(
          "acme/quiet",
          NewTab.on("final", () => null),
        );
        expect((yield* newTabWith([mine, palette])).id).toBe("acme/mine/box");
        expect((yield* newTabWith([palette, none])).id).toBeNull();
      }),
  );

  it.effect(
    "skips a handler that throws or returns what is not an id, with a warning that names its plugin",
    () =>
      Effect.gen(function* () {
        const palette = placed(
          "pico/palette-ui",
          NewTab.on("extend", () => "pico/palette-ui/box"),
        );
        const throws = placed(
          "acme/throws",
          NewTab.on("final", () => {
            throw new Error("no picker today");
          }),
        );
        const number = placed(
          "acme/number",
          NewTab.on("final", () => 7 as never),
        );
        const { id, warnings } = yield* newTabWith([palette, throws, number]);
        expect(id).toBe("pico/palette-ui/box");
        expect(warnings.map((line) => line.slice(0, 60))).toStrictEqual([
          "the pico/ui/new-tab handler of acme/number failed; the hook ",
          "the pico/ui/new-tab handler of acme/throws failed; the hook ",
        ]);
      }),
  );
});
