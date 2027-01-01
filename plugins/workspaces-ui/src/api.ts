import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { Plugin } from "@usepico/kernel-api";
import { MentionSource } from "@usepico/mentions-ui/api";
import { PaletteSource } from "@usepico/palette-ui/api";
import { type IconName, UiHook, UiPlugin } from "@usepico/ui/client";
import { Group, rules, Session } from "./groups.ts";

export { Group, Listed, Session } from "./groups.ts";

export const WorkspacesUiApi = Plugin.api("pico/workspaces-ui", {});

export class SessionTree extends Feature.Service<SessionTree>()("pico/workspaces-ui/tree", {
  props: Schema.Struct({}),
}) {}

export class SessionRow extends Feature.Service<SessionRow>()("pico/workspaces-ui/session-row", {
  props: Schema.Struct({
    session: Session,
    current: Schema.Boolean,
    showsWorkspace: Schema.Boolean.annotate({
      description:
        "True when the heading of the row's group does not name the session's workspace, as in the groups of \"Needs you first\". The row then draws session.workspace.name, cut to the room it has, after its mark or in place of its time, and a row that draws neither leaves the workspace out of its description. A session without a workspace has none to draw.",
    }),
    pinned: Schema.Boolean.annotate({
      description:
        "True when the user pinned the session, in whichever group it is drawn: a pinned session that asks or failed is in Needs you. pico's own row then has an Unpin button where it has Archive, unless the session runs or asks, when it has neither. A replacement row has no such button, and the user unpins from the session's menu.",
    }),
  }),
}) {}

export const sessionsType = "pico/workspaces-ui/sessions";
export const workspacesType = "pico/workspaces-ui/workspaces";
export const sessionMentionsType = "pico/workspaces-ui/session-mentions";

export const Groups = UiHook.define({
  description:
    'The groups of sessions that the session tree shows, in order, each as { id, title, sessions }. The value depends on the grouping the user chose on this device, and a handler tells the two apart by the ids it gets. "Group by workspace" gives "Pinned" (pico/workspaces-ui/pinned) when a session is pinned, "No workspace" (pico/workspaces-ui/unplaced) when a draft or a root session that opened in no workspace needs it (its sessions have workspace null), one group for each open workspace in the order its workspace opened, with the id of that workspace, and "Archived or missing workspace" (pico/workspaces-ui/homeless) when drafts need it. "Needs you first" gives "Needs you" (pico/workspaces-ui/needs-you), the sessions whose mark is needs you or failed, newest lastMessage first, then "Pinned" (pico/workspaces-ui/pinned) when a session is pinned, then "Recent" (pico/workspaces-ui/recent), all other sessions with the drafts first, then newest lastMessage first, across all workspaces; a group that has no session is not in the value. Pinned holds the sessions the user pinned, on every device, oldest pin first, which a message, a reply or a mark does not change, and a pinned session is in no other group, except that in "Needs you first" one whose mark is needs you or failed is in Needs you until the mark clears; a handler knows a pin by the group, and the session record has no field for it. A session in an archived workspace is not in the value, pinned or not, and an archived session is in none. Pinned draws every session it has, with no "Show N more". A handler written for workspace ids does not find them in "Needs you first", where it can still reorder, filter and add its own groups. The group of a workspace keeps its heading\'s menu wherever it is moved or however it is renamed; the headings of the other groups have none. Each session is one record: id, title, created (milliseconds since the epoch, from its id), lastMessage (milliseconds since the epoch of the newest message of the session: an input the user sent, or the end of a run that is Done, WaitingForUser or Failed; a notice, a stop and a mark do not move it; it is created when there is none, so a handler that sorts needs no fallback, and it is the value pico sorts and labels by), mark (needs you, running, failed, unread or null), workspace ({ id, name } or null) and draft (true for a new session that pico does not have yet). Sessions that are archived are not in the value, and the sessions of each workspace are ordered by lastMessage, newest first, after its drafts. While the pointer is over the list nothing that is drawn moves: a group or session keeps its place, a drawn session stays drawn and a folded one stays folded, also when it gets a mark or climbs into the first five. A session keeps the group it was drawn in even when the value now lists it in another group, so a group that a handler makes only while sessions ask does not draw them until the pointer leaves, and a group that was drawn stays, with its title, while any of its sessions is still listed. What a row offers is held too: a session that pico had keeps the Pin or Unpin it was drawn with, unless this window\'s user pinned or unpinned it. A session that this window\'s user pins or unpins goes to the group the value lists it in at once, drawn there, and that group joins with it; a pin from another device waits for the pointer to leave, as a mark does. Only a session that pico had in no group before is drawn at once, in the group the value lists it in when that group was already drawn, and a group that holds one, or none, joins with it. A group that returns after it was gone from the list when the pointer entered draws its first five, as a group does that the pointer did not hold. A new choice of grouping applies at once and holds from what is then drawn. A session that is archived meanwhile keeps its place for an Undo. Pico draws a group\'s first five sessions (the first nine in Recent, all of Pinned) in the order the handler gave, and also, in their places, every session with a mark, every draft and the session shown in the Panel in use, so a group with many of them draws more. The rest is behind a "Show N more" row, and the user can collapse a group by its heading to draw none. A handler may reorder, rename or drop groups, split and merge them, move sessions between them and reorder them, and leave a session out, which hides it from this list only: the search box that Mod+K opens and Ctrl+Tab do not use this hook, and Mod+K is how a session left out is still reached. A handler adds groups only with ids under its own plugin name, such as acme/pins-ui/pinned for acme/pins-ui. A handler is skipped, with a warning that names its plugin, when it throws, returns data the schema rejects, adds a group outside its own plugin name, lists a group or a session twice, lists a session that was not in the value it got, or changes a session record: the title of a row is drawn by its SessionRow, not by this hook. A draft that the handlers leave out comes back at the top of its original group, or else in that group\'s heading put back on top, and a draft is always drawn by pico as a row with its Draft or Sending label and its discard button, which a draft being sent does not have. Handlers are pure, so the list changes when pico\'s data does and not when a plugin\'s own state changes.',
  value: Schema.Array(Group),
  onFailure: "skip",
  check: rules,
});

const isIconName = (value: unknown): value is IconName => typeof value === "string";

export const Page = Schema.Struct({
  feature: Schema.String,
  icon: Schema.declare(isIconName),
});
export type Page = typeof Page.Type;

const pageRules = ({ plugin, input, output }: UiHook.Ran<ReadonlyArray<Page>>) => {
  const known = new Set(input.map(({ feature }) => feature));
  const added = output.find(
    ({ feature }) => !known.has(feature) && !feature.startsWith(`${plugin}/`),
  );
  if (added !== undefined) return `added the page ${added.feature}, which is outside ${plugin}/`;
  const given = new Map<string, string>(input.map((page) => [page.feature, page.icon]));
  const restyled = output.find(
    ({ feature, icon }) => given.has(feature) && given.get(feature) !== icon,
  );
  if (restyled !== undefined)
    return `changed the icon of the page ${restyled.feature}, which a handler may move or drop but not edit`;
  const repeated = output.find(
    ({ feature }, at) => output.findIndex((page) => page.feature === feature) !== at,
  );
  return repeated === undefined ? undefined : `lists the page ${repeated.feature} twice`;
};

export const Pages = UiHook.define({
  description:
    "The pages that the session tree lists in a row of buttons below its sessions, in order, each as { feature, icon }. The value starts empty. feature is the name of a Feature that a UI plugin lists in `tabs`: the button shows that tab's title and the icon, and a click opens the tab in the Panel in use, or shows it where it is open already, in any Panel or Space. Mod+click opens it beside. A page whose Feature is not in `tabs` shows nothing. icon is the name of an icon: one of pico's own set, or one that a UI plugin adds in a handler of pico/ui/icons under its plugin name with / as -, such as acme-notes-ui-notes. A user plugin that uses any other name fails its type check. A name that nothing draws leaves an empty space beside a title that still works. A handler may keep, reorder or drop any page, but not edit one, and adds pages only of Features under its own plugin name, such as acme/notes-ui/notes for acme/notes-ui. A handler that adds another plugin's Feature, changes the icon of a page it got, lists a Feature twice, throws or returns pages the schema rejects is skipped with a warning that names its plugin.",
  value: Schema.Array(Page),
  onFailure: "skip",
  check: pageRules,
});

export const WorkspacesUi = UiPlugin.api("pico/workspaces-ui", {
  features: [
    SessionTree,
    SessionRow,
    PaletteSource(sessionsType),
    PaletteSource(workspacesType),
    MentionSource(sessionMentionsType),
  ],
  hooks: { groups: Groups, pages: Pages },
});
