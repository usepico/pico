import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { warningsInto } from "@usepico/kernel/testing";
import { FirstOpen, UiPlugin } from "@usepico/ui/client";

const placed = (plugin: string, handler: ReturnType<typeof FirstOpen.on>) => ({
  ...handler,
  plugin,
});

// The id the hook gives with these handlers, and each warning.
const firstOpenWith = (handlers: ReadonlyArray<ReturnType<typeof placed>>) =>
  Effect.gen(function* () {
    const warnings: Array<string> = [];
    const runner = yield* FirstOpen.runner.pipe(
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

describe("the first-open hook", () => {
  it.effect("is pico/ui/first-open and starts as null, the blank Space", () =>
    Effect.gen(function* () {
      expect(FirstOpen.name).toBe("pico/ui/first-open");
      expect(yield* firstOpenWith([])).toStrictEqual({ id: null, warnings: [] });
    }),
  );

  it.effect(
    "gives the id the last handler by stage returns, so a user's plugin at a later stage wins",
    () =>
      Effect.gen(function* () {
        const chat = placed(
          "pico/workspaces-ui",
          FirstOpen.on("extend", () => "pico/workspaces-ui/chat"),
        );
        const mine = placed(
          "acme/mine",
          FirstOpen.on("final", () => "acme/mine/layout"),
        );
        const none = placed(
          "acme/quiet",
          FirstOpen.on("final", () => null),
        );
        expect((yield* firstOpenWith([mine, chat])).id).toBe("acme/mine/layout");
        expect((yield* firstOpenWith([chat, none])).id).toBeNull();
      }),
  );

  it.effect(
    "skips a handler that throws or returns what is not an id, with a warning that names its plugin",
    () =>
      Effect.gen(function* () {
        const chat = placed(
          "pico/workspaces-ui",
          FirstOpen.on("extend", () => "pico/workspaces-ui/chat"),
        );
        const throws = placed(
          "acme/throws",
          FirstOpen.on("final", () => {
            throw new Error("no layout today");
          }),
        );
        const number = placed(
          "acme/number",
          FirstOpen.on("final", () => 7 as never),
        );
        const { id, warnings } = yield* firstOpenWith([chat, throws, number]);
        expect(id).toBe("pico/workspaces-ui/chat");
        expect(warnings.map((line) => line.slice(0, 64))).toStrictEqual([
          "the pico/ui/first-open handler of acme/number failed; the hook g",
          "the pico/ui/first-open handler of acme/throws failed; the hook g",
        ]);
      }),
  );
});
