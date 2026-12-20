// Runs pico/ui on a real kernel beside plugins that each name files through the bundles hook.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { type Mounted, type Script, withKernel } from "@usepico/kernel/testing";
import { Actions, Hooks, Plugin, type PluginName } from "@usepico/kernel-api";
import { ui } from "@usepico/ui";
import { AbsolutePath, Sha256, UiApi } from "@usepico/ui/api";

export { tempDir, warningsInto } from "@usepico/kernel/testing";

export const writeText = (path: string, text: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.writeFileString(path, text)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const writeBytes = (path: string, bytes: Uint8Array) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.writeFile(path, bytes)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const removed = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.remove(path)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const sha256Of = (content: string | Uint8Array) =>
  new Bun.CryptoHasher("sha256").update(content).digest("hex");

export const list = Actions.call(UiApi.actions.list, {});

export const source = (sha256: string) =>
  Actions.call(UiApi.actions.source, { sha256: Sha256.make(sha256) });

// The message pico/ui/source fails with for sha256.
export const sourceFailure = (sha256: string) =>
  Effect.map(Effect.orDie(Effect.flip(source(sha256))), (failed) => failed.message);

// Appends one entry under plugin for each of files to the bundles hook's value.
const appending = (plugin: PluginName, files: ReadonlyArray<string>) =>
  Hooks.on(
    UiApi.hooks.bundles,
    (bundles) =>
      Effect.succeed([
        ...bundles,
        ...files.map((file) => ({ plugin, file: AbsolutePath.make(file) })),
      ]),
    { stage: "extend" },
  );

const TodoApi = Plugin.api("acme/todo", {});
const NotesApi = Plugin.api("acme/notes", {});
const GoneApi = Plugin.api("acme/gone", {});

// acme/todo, acme/notes or acme/gone, naming each of files as its bundle.
export const naming = (name: "todo" | "notes" | "gone", files: ReadonlyArray<string>): Mounted => [
  name,
  name === "todo"
    ? Plugin.define(TodoApi, { setup: () => appending(TodoApi.name, files) })
    : name === "notes"
      ? Plugin.define(NotesApi, { setup: () => appending(NotesApi.name, files) })
      : Plugin.define(GoneApi, { setup: () => appending(GoneApi.name, files) }),
];

const FailingApi = Plugin.api("acme/failing", {});
const RelativeApi = Plugin.api("acme/relative", {});

// acme/failing, whose bundles handler fails.
export const failing: Mounted = [
  "failing",
  Plugin.define(FailingApi, {
    setup: () =>
      Hooks.on(UiApi.hooks.bundles, () => Effect.fail("the build is missing"), {
        stage: "extend",
      }),
  }),
];

// acme/relative, whose bundles handler appends a relative path, as a plugin without types could.
export const relative: Mounted = [
  "relative",
  Plugin.define(RelativeApi, {
    setup: () =>
      Hooks.on(
        UiApi.hooks.bundles,
        (bundles) =>
          Effect.succeed([
            ...bundles,
            { plugin: RelativeApi.name, file: "dist/ui.js" as AbsolutePath },
          ]),
        { stage: "extend" },
      ),
  }),
];

export const withUi = <A>(plugins: ReadonlyArray<Mounted>, script: Script<A>) =>
  withKernel([["ui", ui], ...plugins], script);
