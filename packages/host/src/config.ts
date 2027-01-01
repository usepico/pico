import * as Effect from "effect/Effect";
import { userDir } from "./home.ts";
import { ownPackages } from "./own-plugins.ts";
import { type PicoToml, readPicoToml, withValidEnabled } from "./pico-toml/pico-toml.ts";
import { userFolders } from "./user-plugins/user-folders.ts";

const presetToml = (packages: ReadonlyArray<string>): PicoToml => ({
  plugins: new Map(packages.map((name) => [name, { enabled: true }])),
  unknownKeys: [],
});

// pico.toml as a start of this release reads it. One function decides for a start, a restart, an update
// and a plugins check, so none of them accepts a file another refuses.
export const readConfig = (options: {
  readonly home: string;
  readonly release: string;
  readonly builtin: ReadonlyArray<string>;
  // The packages a restricted start runs, besides the builtin ones. pico.toml is not read then.
  readonly preset?: ReadonlyArray<string>;
}) =>
  Effect.gen(function* () {
    const { home, release, builtin, preset } = options;
    const file = `${userDir(home)}/pico.toml`;
    const own = yield* ownPackages(release);
    const folders = yield* userFolders(home);
    const installed = new Set([
      ...builtin,
      ...own.map(({ package: pkg }) => pkg),
      ...(folders ?? []).map(({ package: pkg }) => pkg),
    ]);
    const toml =
      preset === undefined
        ? yield* Effect.fromResult(withValidEnabled(file, yield* readPicoToml(file), installed))
        : presetToml([...builtin, ...preset]);
    return { toml, own, folders };
  });

export const checkConfig = (options: Parameters<typeof readConfig>[0]) =>
  Effect.asVoid(readConfig(options));
