// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { settled } from "../../test/document.ts";
import { installNative } from "../../test/native.ts";

let bar: boolean | undefined = true;
const native = installNative({ Shell: ["atRoot", "addListener"] }, (_plugin, method) => {
  if (method !== "atRoot") return undefined;
  if (bar === undefined) throw new Error("not implemented");
  return { bar };
});
const { nativeShell } = await import("@usepico/ui-mobile/shell-native");

it.effect(
  "asks the app whether it has a bar, and takes an app that fails the call for one without",
  () =>
    Effect.gen(function* () {
      bar = true;
      expect(yield* nativeShell.pages.atRoot(true)).toBe(true);
      expect(native.calls.at(-1)).toMatchObject({
        plugin: "Shell",
        method: "atRoot",
        options: { root: true },
      });
      bar = false;
      expect(yield* nativeShell.pages.atRoot(false)).toBe(false);
      bar = undefined;
      expect(yield* Effect.flip(nativeShell.pages.atRoot(true))).toContain("not implemented");
    }),
);

it.effect("hears the name the app tells it", () =>
  Effect.gen(function* () {
    const heard = yield* Effect.forkChild(Stream.runHead(nativeShell.host));
    yield* settled(() => native.heard("Shell", "host"));
    native.tell("Shell", "host", { name: "Trainer", hostId: "h" });
    expect(yield* Fiber.join(heard)).toStrictEqual(Option.some({ name: "Trainer", hostId: "h" }));
  }),
);
