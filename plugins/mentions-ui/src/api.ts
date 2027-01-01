import * as Schema from "effect/Schema";
import { ActionName, Plugin } from "@usepico/kernel-api";
import { UiHook, UiPlugin } from "@usepico/ui/client";

export const MentionsUiApi = Plugin.api("pico/mentions-ui", {});

export const popupType = "pico/mentions-ui/popup";

export {
  commandFailed,
  type Item,
  MentionSource,
  type SourceImpl,
  type SourceService,
  type Where,
} from "./key.ts";

export const Source = Schema.Struct({
  type: ActionName,
  title: Schema.String,
  order: Schema.optionalKey(Schema.Int),
});
export type Source = typeof Source.Type;

const outsideOwnTypes = ({ plugin, input, output }: UiHook.Ran<ReadonlyArray<Source>>) => {
  const known = new Set(input.map(({ type }) => type));
  const added = output.find(({ type }) => !known.has(type) && !type.startsWith(`${plugin}/`));
  if (added !== undefined)
    return `added a source of type ${added.type}, which is outside ${plugin}/`;
  const repeated = output.find(({ type }, at) => output.findIndex((s) => s.type === type) !== at);
  return repeated === undefined ? undefined : `lists the source type ${repeated.type} twice`;
};

export const Sources = UiHook.define({
  description:
    "The groups of the list that typing @ in the message field opens, in the order they show, each as { type, title, order? }. The value starts empty. A handler may keep, reorder or drop any group, and adds groups only of types under its own plugin name, such as acme/tickets-ui/tickets for acme/tickets-ui; a handler that adds a group of another plugin's type, lists a type twice, throws or returns groups the schema rejects is skipped. The plugin that owns a type provides its source with `MentionSource(type).toLayer({ search })` in the `features` of its UI plugin. `search(query, where)` answers a Stream of whole lists of items `{ type, id, label, detail?, marks? }`, each replacing the group's rows. `marks` are the [from, to) UTF-16 ranges of `label` to draw bold and underlined, in order and apart; a source that sends marks outside the label is treated as one that sends an item of another shape. `query` is the text typed after the @. `where` is `{ session, workspace, started }`: the session of the message field, its workspace as `{ id, name, projects, archived }` or null, and whether pico has the session, which is false for a draft. The workspace is null for a session in no workspace, and for a draft that has not chosen one or chose No workspace. Picking an item writes the mention of its `type` and `id` into the field with `writeMention`, and the plugin that owns the type must expand it in `pico/mentions/expand`. A search that fails with `UiPlugin.CommandFailed` puts its message in its group's place and is asked again every second; use `commandFailed` for a failed Daemon call. A search that throws or sends an item of another shape shows \"<title> could not be searched.\", one that ends without an answer shows nothing, an item of the same type and id sent twice shows once, and a source with no answer after 10 seconds is warned about once and joins the list when it answers. Each warning names the plugin. The other groups work meanwhile. The first list shows when every group has answered or failed, or 100 ms after the first group with an item, whichever is first, and each group's later list joins it and keeps the row the user has highlighted. A group may have an integer `order`: the list shows the groups by it, smaller first, and a group without one after all that have one, in the order of the hook, so a filter handler reorders groups by changing `order`. pico/skills-ui, pico/files-ui, pico/workspaces-ui and pico/automation-ui use 1, 2, 3 and 4. While another group has items, has not answered or has failed, a group shows its first 5 items, and a group alone shows all it sent; an item the list showed stays shown while its source still sends it. Up from the first row goes to the last.",
  value: Schema.Array(Source),
  onFailure: "skip",
  check: outsideOwnTypes,
});

export const MentionsUi = UiPlugin.api("pico/mentions-ui", { hooks: { sources: Sources } });
