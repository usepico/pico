import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { Plugin } from "@usepico/kernel-api";
import { PaletteSource } from "@usepico/palette-ui/api";
import { UiHook, UiPlugin } from "@usepico/ui/client";
import { Group, rules, Session } from "./groups.ts";

export { Group, Listed, Session } from "./groups.ts";

export const WorkspacesUiApi = Plugin.api("pico/workspaces-ui", {});

export class SessionTree extends Feature.Service<SessionTree>()("pico/workspaces-ui/tree", {
  props: Schema.Struct({}),
}) {}

export class SessionRow extends Feature.Service<SessionRow>()("pico/workspaces-ui/session-row", {
  props: Schema.Struct({ session: Session, current: Schema.Boolean }),
}) {}

export const sessionsType = "pico/workspaces-ui/sessions";
export const workspacesType = "pico/workspaces-ui/workspaces";

export const Groups = UiHook.define({
  description:
    "The groups of sessions that the session tree shows, in order, each as { id, title, sessions }. The value starts with \"No workspace\" when drafts need it, one group for each open workspace in the order its workspace opened, and \"Archived or missing workspace\" when drafts need it. A group of a workspace has the id of that workspace and keeps its heading's menu wherever it is moved or however it is renamed; the other groups of pico have ids under pico/workspaces-ui/. Each session is one record: id, title, created (milliseconds since the epoch, from its id), mark (needs you, running, failed, unread or null), workspace ({ id, name } or null) and draft (true for a new session that pico does not have yet). Sessions that are archived are not in the value. A handler may reorder, rename or drop groups, split and merge them, move sessions between them and reorder them, and leave a session out, which hides it from this list only: the search box that Mod+K opens and Ctrl+Tab do not use this hook, and Mod+K is how a session left out is still reached. A handler adds groups only with ids under its own plugin name, such as acme/pins-ui/pinned for acme/pins-ui, which have no folder icon. A handler is skipped, with a warning that names its plugin, when it throws, returns data the schema rejects, adds a group outside its own plugin name, lists a group or a session twice, lists a session that was not in the value it got, or changes a session record: the title of a row is drawn by its SessionRow, not by this hook. A draft that the handlers leave out comes back at the top of its original group, or else in that group's heading put back on top, and a draft is always drawn by pico as a row with its Draft or Sending label and its discard button. Handlers are pure, so the list changes when pico's data does and not when a plugin's own state changes.",
  value: Schema.Array(Group),
  onFailure: "skip",
  check: rules,
});

export const WorkspacesUi = UiPlugin.api("pico/workspaces-ui", {
  features: [SessionTree, SessionRow, PaletteSource(sessionsType), PaletteSource(workspacesType)],
  hooks: { groups: Groups },
});
