import type { Link } from "../document.ts";
import styles from "../view.module.css";
import type { Place } from "./rows.ts";

const percent = (part: number) => `${part * 100}%`;

// The links of a page, which lie under its text so that the text on a link can be selected. They take the focus and
// Enter themselves, and followed hands them the clicks that land on the text.
export const linksLayer = (links: ReadonlyArray<Link>, go: (goal: Place) => void) => {
  const layer = document.createElement("div");
  layer.className = styles.links ?? "";
  for (const { area, goal } of links) {
    const link = document.createElement("a");
    link.className = styles.link ?? "";
    link.dataset.testid = "pdf-ui/link";
    Object.assign(link.style, {
      left: percent(area.left),
      top: percent(area.top),
      width: percent(area.width),
      height: percent(area.height),
    });
    if (goal.kind === "web") {
      link.href = goal.href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.ariaLabel = goal.href;
    } else {
      link.href = `#${goal.page + 1}`;
      link.ariaLabel = `Page ${goal.page + 1}`;
      link.addEventListener("click", (event) => {
        event.preventDefault();
        go(goal);
      });
    }
    layer.append(link);
  }
  return layer;
};

const linkAt = ({ clientX, clientY }: MouseEvent) =>
  document
    .elementsFromPoint(clientX, clientY)
    .find((each): each is HTMLAnchorElement => each.classList.contains(styles.link ?? ""));

const selects = () => getSelection()?.isCollapsed === false;

// A finger that stays longer selects the text.
const longestTap = 500;

// Calls tapped for each click on node. Safari on a phone gives no click for about half of the taps on the text of a
// page, so there a tap is a finger that goes down and up on the same link.
const onTap = (node: HTMLElement, tapped: (event: PointerEvent) => void, signal: AbortSignal) => {
  if (!matchMedia("(pointer: coarse)").matches)
    return node.addEventListener("click", tapped, { signal });
  let link: HTMLAnchorElement | undefined;
  let since = 0;
  node.addEventListener(
    "pointerdown",
    (event) => {
      // A tap ends the selection there is, and Safari has done that when the finger goes up.
      link = selects() ? undefined : linkAt(event);
      since = event.timeStamp;
    },
    { signal },
  );
  node.addEventListener(
    "pointerup",
    (event) => {
      if (link !== undefined && link === linkAt(event) && event.timeStamp - since < longestTap)
        tapped(event);
    },
    { signal },
  );
};

// Makes the text of the pages in node behave as the links under it: a click that selected nothing follows the link,
// and the pointer shows it.
export const followed = (node: HTMLElement, signal: AbortSignal) => {
  onTap(
    node,
    (event) => {
      if (event.target instanceof HTMLAnchorElement || selects()) return;
      linkAt(event)?.click();
    },
    signal,
  );
  node.addEventListener(
    "pointermove",
    (event) => {
      const link = linkAt(event);
      node.classList.toggle(styles.overLink ?? "", link !== undefined);
      node.title = link?.target === "_blank" ? link.href : "";
    },
    { signal },
  );
};
