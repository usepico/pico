import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Html from "effect/ui/html/Html";
import type * as ContextMenu from "effect/ui/kit/ContextMenu";
import { icon, type IconName } from "@usepico/ui/client";
import { Choice, Target, TreeMessage } from "../tree-model.ts";
import styles from "../tree.module.css";

const choiceOf = Schema.decodeUnknownOption(Choice);

interface Entry {
  readonly value: Choice;
  readonly label: string;
  readonly icon: IconName;
}

const open: Entry = { value: "open", label: "Open to the side", icon: "panel-right" };
const archive: Entry = { value: "archive", label: "Archive", icon: "archive" };
const pin = (pinned: boolean): Entry => ({
  value: pinned ? "unpin" : "pin",
  label: pinned ? "Unpin" : "Pin",
  icon: "pico-workspaces-ui-pin",
});

// Each inner array is a group, set off from the next by a line.
const groupsOf = (target: Target | null, pinned: boolean): ReadonlyArray<ReadonlyArray<Entry>> => {
  switch (target?._tag) {
    case "Session":
      return [[pin(pinned)], [open], [{ value: "copy", label: "Copy ID", icon: "copy" }, archive]];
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

export const itemsOf = (target: Target | null, pinned: boolean) =>
  groupsOf(target, pinned)
    .flat()
    .map(({ value, label }) => ({ value, label }));

export const menuOf = <Msg>(
  h: Html.H<Msg>,
  parts: ContextMenu.ContextMenuParts,
  target: Target | null,
  pinned: boolean,
) =>
  parts
    .positioner(h.div.class(styles.positioner))
    .children(
      parts
        .popup(h.div.class(styles.menu))
        .children(
          ...groupsOf(target, pinned).flatMap((group, nth) => [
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

export const emitsOf = (triggers: ReadonlyMap<string, Target>) => ({
  RequestedOpen: ({ triggerId }: { readonly triggerId?: string | null | undefined }) =>
    TreeMessage.OpenedMenu({ target: triggers.get(triggerId ?? "") ?? null }),
  RequestedClose: () => TreeMessage.ClosedMenu(),
  Picked: ({ value }: { readonly value: string }) =>
    Option.match(choiceOf(value), {
      onNone: () => undefined,
      onSome: (choice) => TreeMessage.PickedChoice({ choice }),
    }),
  Highlighted: () => undefined,
  Settled: () => undefined,
});
