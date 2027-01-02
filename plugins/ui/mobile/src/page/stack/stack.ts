import type { OpenRequest } from "@usepico/ui-page/front-end";
import { followed, identityOf } from "@usepico/ui-page/tab";
import { idPattern, type Page } from "../service/stack-store.ts";

export type { Page };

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

export const restored = (pages: ReadonlyArray<Page>): Stack =>
  pages.reduce<Stack>(
    (stack, { id, tab }) => opened(stack, { ...tab, where: "tab", caller: null }, id),
    start,
  );

// Ids of the pages above home, never reused while a stack that holds one is saved, so a closed page's place
// cannot come back under a new page. after(pages) goes on past the highest number that saved pages use.
export const makeIds = () => {
  let made = 0;
  return {
    next: () => {
      made += 1;
      return `page-${made}`;
    },
    after: (pages: ReadonlyArray<Page>) => {
      made = Math.max(0, ...pages.map(({ id }) => Number(idPattern.exec(id)?.[1] ?? 0)));
    },
  };
};

// The stack after a draft moved to another id, and the pages whose tab changed with it; none when no page follows it.
export const movedDraft = (stack: Stack, from: string, to: string) => {
  const pages = stack.map((page) => ({ page, tab: followed(page.tab, from, to) }));
  const [first, ...rest] = pages.map(({ page, tab }) =>
    tab === undefined ? page : { id: page.id, tab },
  );
  if (first === undefined || pages.every(({ tab }) => tab === undefined)) return undefined;
  return {
    stack: [first, ...rest] satisfies Stack,
    moved: pages.flatMap(({ page, tab }) => (tab === undefined ? [] : [{ id: page.id, tab }])),
  };
};
