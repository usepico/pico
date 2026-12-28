import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { type Script, withKernel } from "@usepico/kernel/testing";
import { Action, Plugin } from "@usepico/kernel-api";
import { makeSettings } from "@usepico/settings";
import { Setting, SettingsApi } from "@usepico/settings/api";
import { seedSettings } from "@usepico/settings/testing";
import type { Keychain } from "@usepico/settings";
import { fakeKeychain } from "@usepico/settings/testing";

export { tempDir } from "@usepico/kernel/testing";

type Mounted = Parameters<typeof withKernel>[0][number];

// A setting of a test plugin, with the check its owner runs on save, if any.
export const declare = <A>(
  setting: Setting<A>,
  check?: (value: A) => Effect.Effect<string | null, unknown>,
) => ({
  start: Effect.andThen(
    Setting.define(setting),
    check === undefined ? Effect.void : Setting.check(setting, check),
  ),
  current: Effect.map(
    Setting.get(setting),
    (value) => [setting.key, Schema.encodeSync(setting.schema)(value)] as const,
  ),
});

// A plugin that declares settings, and answers what get gives for each of them.
export const owner = (
  name: "acme/notes" | "acme/ci" | "acme/bad",
  ...all: Array<ReturnType<typeof declare>>
) => {
  const api = Plugin.api(name as "acme/notes", {
    actions: {
      current: Action.define({ description: "The value of each setting.", output: Schema.Json }),
    },
  });
  return [
    name.split("/")[1] ?? name,
    Plugin.define(api, {
      requires: [SettingsApi],
      setup: () =>
        Effect.gen(function* () {
          yield* Effect.forEach(all, ({ start }) => start, { discard: true });
          return {
            current: {
              run: () =>
                Effect.map(
                  Effect.forEach(all, ({ current }) => current),
                  (entries) => Object.fromEntries(entries),
                ),
            },
          };
        }),
    }),
  ] as const satisfies Mounted;
};

export const run = <A, E>(
  plugins: ReadonlyArray<Mounted>,
  script: Script<A, E>,
  dir?: string,
  keychain: Keychain = fakeKeychain(),
) =>
  withKernel(
    [["settings", makeSettings(keychain)], ...plugins],
    script,
    dir === undefined ? {} : { dir },
  );

export const seeded = (dir: string, values: Readonly<Record<string, Schema.Json>>) =>
  seedSettings(`${dir}/settings`, values);

// Polls until the effect answers something done accepts.
export const until = <A, E, R>(effect: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  Effect.gen(function* () {
    for (let tries = 0; tries < 200; tries++) {
      const value = yield* effect;
      if (done(value)) return value;
      yield* Effect.yieldNow;
    }
    return yield* Effect.die("until: the effect never answered what was asked");
  });
