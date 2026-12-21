// Plugins that name any file as their bundle, for tests of a front-end that loads bundles.
import * as Effect from "effect/Effect";
import { Hooks, Plugin, type PluginName } from "@usepico/kernel-api";
import { AbsolutePath, UiApi } from "@usepico/ui/api";

const appending = (plugin: PluginName, file: string) =>
  Hooks.on(
    UiApi.hooks.bundles,
    (bundles) => Effect.succeed([...bundles, { plugin, file: AbsolutePath.make(file) }]),
    { stage: "extend" },
  );

const apis = {
  todo: Plugin.api("acme/todo", {}),
  notes: Plugin.api("acme/notes", {}),
  bad: Plugin.api("acme/bad", {}),
};

// acme/<name>, naming file as its bundle, with its package name.
export const naming = (name: keyof typeof apis, file: string) => ({
  name: `@acme/${name}`,
  definition:
    name === "todo"
      ? Plugin.define(apis.todo, { setup: () => appending(apis.todo.name, file) })
      : name === "notes"
        ? Plugin.define(apis.notes, { setup: () => appending(apis.notes.name, file) })
        : Plugin.define(apis.bad, { setup: () => appending(apis.bad.name, file) }),
});
