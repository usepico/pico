// Plugins that name any file as their bundle, for tests of a front-end that loads bundles.
import * as Effect from "effect/Effect";
import { Hooks, Plugin, type PluginName } from "@usepico/kernel-api";
import { AbsolutePath, UiApi } from "@usepico/ui/api";

const TodoApi = Plugin.api("acme/todo", {});
const NotesApi = Plugin.api("acme/notes", {});

const appending = (plugin: PluginName, file: string) =>
  Hooks.on(
    UiApi.hooks.bundles,
    (bundles) => Effect.succeed([...bundles, { plugin, file: AbsolutePath.make(file) }]),
    { stage: "extend" },
  );

// acme/todo or acme/notes, naming file as its bundle, with its package name.
export const naming = (name: "todo" | "notes", file: string) => ({
  name: `@acme/${name}`,
  definition:
    name === "todo"
      ? Plugin.define(TodoApi, { setup: () => appending(TodoApi.name, file) })
      : Plugin.define(NotesApi, { setup: () => appending(NotesApi.name, file) }),
});
