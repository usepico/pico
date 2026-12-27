import * as BunServices from "@effect/platform-bun/BunServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Host from "@usepico/host";
import { Plugin } from "@usepico/kernel-api";
import { counted, plain, reportOf, requirer } from "./host.ts";

const notes = {
  package: "@acme/notes",
  definition: Plugin.define(Plugin.api("acme/notes", {}), { setup: () => Effect.void }),
};
const solo = {
  package: "solo",
  definition: Plugin.define(Plugin.api("acme/solo", {}), { setup: () => Effect.void }),
};
const shy = {
  package: "@acme/shy",
  definition: Plugin.define(Plugin.api("acme/shy", {}), {
    defaultEnabled: false,
    setup: () => Effect.void,
  }),
};
const counter = counted();
export const plugins = [counter.plugin, plain, requirer, notes, solo, shy];

export const P = plain.package;
export const C = counter.plugin.package;

export const withFs = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem>) =>
  effect.pipe(Effect.provide(BunServices.layer));

export const switchingFor = (
  home: string,
  onFile?: (fs: FileSystem.FileSystem) => FileSystem.FileSystem,
) =>
  Effect.gen(function* () {
    const report = yield* reportOf(home, plugins);
    const fs = yield* FileSystem.FileSystem;
    return yield* Host.switching(home, report).pipe(
      Effect.provideService(FileSystem.FileSystem, onFile === undefined ? fs : onFile(fs)),
    );
  }).pipe(Effect.provide(BunServices.layer));
