import * as Effect from "effect/Effect";
import { userDir } from "./home.ts";
import { ownPackages } from "./own-plugins.ts";
import { readPicoToml, withValidEnabled } from "./pico-toml/pico-toml.ts";
import { userFolders } from "./user-plugins/user-folders.ts";

// pico.toml as a start of this release reads it. One function decides for a start, a restart, an update
// and a plugins check, so none of them accepts a file another refuses.
export const readConfig = (options: {
  readonly home: string;
  readonly release: string;
  readonly builtin: ReadonlyArray<string>;
}) =>
  Effect.gen(function* () {
    const { home, release, builtin } = options;
    const file = `${userDir(home)}/pico.toml`;
    const parsed = yield* readPicoToml(file);
    const own = yield* ownPackages(release);
    const folders = yield* userFolders(home);
    const installed = new Set([
      ...builtin,
      ...own.map(({ package: pkg }) => pkg),
      ...(folders ?? []).map(({ package: pkg }) => pkg),
    ]);
    const toml = yield* Effect.fromResult(withValidEnabled(file, parsed, installed));
    return { toml, own, folders };
  });

export const checkConfig = (options: Parameters<typeof readConfig>[0]) =>
  Effect.asVoid(readConfig(options));
