import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { isMod } from "@usepico/ui/client";

const on = (platform: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const own = Object.getOwnPropertyDescriptor(navigator, "platform");
      Object.defineProperty(navigator, "platform", { value: platform, configurable: true });
      return own;
    }),
    (own) =>
      Effect.sync(() =>
        own === undefined
          ? Reflect.deleteProperty(navigator, "platform")
          : Object.defineProperty(navigator, "platform", own),
      ),
  );

it.effect(
  "is Command without Control on a Mac, and Control, with or without the Windows or Super key, elsewhere",
  () =>
    Effect.gen(function* () {
      const held = {
        none: { ctrl: false, meta: false },
        ctrl: { ctrl: true, meta: false },
        meta: { ctrl: false, meta: true },
        both: { ctrl: true, meta: true },
      };
      const modAmong = (platform: string) =>
        on(platform).pipe(
          Effect.map(() =>
            Object.entries(held).flatMap(([name, keys]) => (isMod(keys) ? [name] : [])),
          ),
          Effect.scoped,
        );
      expect(yield* modAmong("MacIntel")).toStrictEqual(["meta"]);
      expect(yield* modAmong("Win32")).toStrictEqual(["ctrl", "both"]);
      expect(yield* modAmong("Linux x86_64")).toStrictEqual(["ctrl", "both"]);
    }),
);
