import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as Schema from "effect/Schema";
import { settings } from "./index.ts";
import { openStore } from "./store.ts";
import { textOf } from "./values.ts";

// Writes values into the settings database of a plugin data directory before pico starts, the way
// save would store them, without checking them against a schema. A key is a setting's full key.
export const seedSettings = (data: string, values: Readonly<Record<string, Schema.Json>>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(data, { recursive: true });
    const store = yield* openStore(data);
    yield* store.save(
      new Map(Object.entries(values).map(([key, value]) => [key, textOf(value)])),
      [],
    );
  }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer), Effect.orDie);

// How a kernel test mounts pico/settings, with its data in dir/settings.
export const settingsMount = ["settings", settings] as const;

// The store pico/settings saves through, for a test that cuts a save short.
export { openStore } from "./store.ts";

// A keychain in memory for a test, which can be made to fail or to hold each call.
export { type FakeKeychain, fakeKeychain } from "../test/fake-keychain.ts";
