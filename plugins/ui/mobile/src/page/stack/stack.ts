import type { OpenRequest } from "@usepico/ui-page/front-end";
import { identityOf, type Tab } from "@usepico/ui-page/tab";

export interface Page {
  readonly id: string;
  readonly tab: Tab;
}

// The pages from the bottom to the one in view. The first is always home, the session list.
export type Stack = readonly [Page, ...Array<Page>];

const home: Page = { id: "home", tab: { feature: "pico/workspaces-ui/tree", props: {} } };

export const start: Stack = [home];

export const topOf = (stack: Stack): Page => stack.at(-1) ?? home;

const lowest = (stack: Stack, count: number): Stack => [home, ...stack.slice(1, count)];

// The stack after a Layout.open: the page that already shows the same tab comes into view and the
// ones above it close; else a page called id takes the place of the page that asked to be replaced,
// which home never is, or goes on top.
export const opened = (
  stack: Stack,
  { feature, props, where, caller }: OpenRequest,
  id: string,
): Stack => {
  const tab = { feature, props };
  const same = stack.findIndex((page) => identityOf(page.tab) === identityOf(tab));
  if (same !== -1) return lowest(stack, same + 1);
  const asked = where === "replace" ? stack.findIndex((page) => page.id === caller) : -1;
  return [...lowest(stack, asked === -1 ? stack.length : asked), { id, tab }];
};

export const back = (stack: Stack): Stack => lowest(stack, stack.length - 1);

export const restored = (tabs: ReadonlyArray<Tab>, newId: () => string): Stack =>
  tabs.reduce<Stack>(
    (stack, tab) => opened(stack, { ...tab, where: "tab", caller: null }, newId()),
    start,
  );
