import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Kernel from "@usepico/kernel";
import { profiles } from "@usepico/profiles";
import { tempDir } from "../test/profiles.ts";

describe("pico/profiles", () => {
  it.effect("is off while pico/loop and pico/tools are off", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const paths = { data: dir, user: dir, homedir: dir };
      const booted = yield* Layer.build(
        Kernel.layer({ plugins: [{ definition: profiles, settings: {}, paths }] }),
      );
      expect(Context.get(booted, Kernel.PluginStatuses).map(({ status }) => status)).toStrictEqual([
        { _tag: "Off", reason: { _tag: "Requires", plugins: ["pico/loop", "pico/tools"] } },
      ]);
    }).pipe(Effect.scoped),
  );
});
