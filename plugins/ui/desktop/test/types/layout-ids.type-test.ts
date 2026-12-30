// Compiled by `bun run typecheck` and never run.
import { type Decision, type GroupId, panelId, type TabId } from "@usepico/ui-desktop/open";

declare const tab: TabId;
declare const group: GroupId;

export const decisions: ReadonlyArray<Decision> = [
  { _tag: "Focus", tab },
  { _tag: "Replace", tab },
  { _tag: "Add", panel: group },
  { _tag: "SplitRight", panel: group },
];

// @ts-expect-error a Panel id where a tab id belongs
export const replacesGroup: Decision = { _tag: "Replace", tab: group };

// @ts-expect-error a tab id where a Panel id belongs in a Decision
export const addsToTab: Decision = { _tag: "Add", panel: tab };

// @ts-expect-error a plain string is no tab id
export const plainTab: TabId = "t-1";

export const named = panelId("space-1", group);

// @ts-expect-error a tab id where a Panel id belongs in panelId
export const namedByTab = panelId("space-1", tab);
