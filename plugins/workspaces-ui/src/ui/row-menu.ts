import * as Schema from "effect/Schema";
import type * as Html from "effect/ui/html/Html";
import type * as ContextMenu from "effect/ui/kit/ContextMenu";
import { SessionId } from "@usepico/transcript/api";
import { WorkspaceId } from "@usepico/workspaces/api";
import { icon, type IconName } from "@usepico/ui/client";
import styles from "./tree.module.css";

export const Target = Schema.Union([
  Schema.TaggedStruct("Session", { id: SessionId }),
  Schema.TaggedStruct("Draft", { id: SessionId }),
  Schema.TaggedStruct("Workspace", { id: WorkspaceId }),
]);
export type Target = typeof Target.Type;

export const Choice = Schema.Literals(["open", "copy", "archive", "rename", "folder"]);
export type Choice = typeof Choice.Type;

export const choiceOf = Schema.decodeUnknownOption(Choice);

interface Entry {
  readonly value: Choice;
  readonly label: string;
  readonly icon: IconName;
}

const open: Entry = { value: "open", label: "Open to the side", icon: "panel-right" };
const archive: Entry = { value: "archive", label: "Archive", icon: "archive" };

// Each inner array is a group, set off from the next by a line.
const groupsOf = (target: Target | null): ReadonlyArray<ReadonlyArray<Entry>> => {
  switch (target?._tag) {
    case "Session":
      return [[open], [{ value: "copy", label: "Copy ID", icon: "copy" }, archive]];
    case "Draft":
      return [[open]];
    case "Workspace":
      return [
        [
          { value: "rename", label: "Rename", icon: "pencil" },
          { value: "folder", label: "Change folder…", icon: "folder" },
        ],
        [archive],
      ];
    case undefined:
      return [];
  }
};

export const itemsOf = (target: Target | null) =>
  groupsOf(target)
    .flat()
    .map(({ value, label }) => ({ value, label }));

export const menuOf = <Msg>(
  h: Html.H<Msg>,
  parts: ContextMenu.ContextMenuParts,
  target: Target | null,
) =>
  parts
    .positioner(h.div.class(styles.positioner))
    .children(
      parts
        .popup(h.div.class(styles.menu))
        .children(
          ...groupsOf(target).flatMap((group, nth) => [
            nth > 0 && parts.separator(h.div.key(`line-${nth}`).class(styles.separator)),
            ...group.map((entry) =>
              parts
                .item({ element: h.div.key(entry.value).class(styles.item), value: entry.value })
                .children(
                  icon(h, entry.icon, styles.icon),
                  h.span.class(styles.itemLabel).children(entry.label),
                ),
            ),
          ]),
        ),
    );
