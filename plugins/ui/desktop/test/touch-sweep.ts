// Touches every control of a page at its middle and 21 px above and below, the way a finger lands on a 44 px target.
import type { Page } from "playwright";

export interface Touched {
  readonly control: string;
  readonly height: number;
  readonly middle: string;
  readonly above: string;
  readonly below: string;
}

const controls = "button, input, select, textarea, [role=tab], [role=radio], [role=switch]";

// A point hits a control when the element at it is the control or inside it, or is another control that is
// nearer to the point.
export const sweep = (page: Page): Promise<ReadonlyArray<Touched>> =>
  page.evaluate(
    ({ selector }) => {
      const root = [...document.querySelectorAll("[data-settings-ui]")].find((each) => {
        const box = each.getBoundingClientRect();
        return (
          document
            .elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
            ?.closest("[data-settings-ui]") === each
        );
      });
      const pane = root?.querySelector("[class*=pane]");
      if (root === null || root === undefined || pane === null || pane === undefined) return [];
      const visible = (each: Element) => {
        const box = each.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && getComputedStyle(each).visibility !== "hidden";
      };
      const centre = (box: DOMRect, y: number) => Math.abs(y - (box.top + box.height / 2));
      const nameOf = (each: Element) =>
        (
          each.getAttribute("aria-label") ??
          each.getAttribute("data-field") ??
          each.textContent ??
          each.tagName
        ).slice(0, 48);
      const check = (control: Element, x: number, y: number) => {
        const hit = document.elementFromPoint(x, y);
        if (hit === null) return "none";
        if (control.contains(hit) || hit.closest("label")?.contains(control) === true) return "ok";
        const other = hit.closest(selector);
        if (
          other !== null &&
          centre(other.getBoundingClientRect(), y) < centre(control.getBoundingClientRect(), y)
        )
          return `nearer ${nameOf(other)}`;
        return `MISS ${hit.tagName.toLowerCase()}.${String(hit.className).slice(0, 24)}`;
      };
      return [...root.querySelectorAll(selector)].filter(visible).map((control) => {
        control.scrollIntoView({ block: "center" });
        const box = control.getBoundingClientRect();
        const x = box.left + box.width / 2;
        const y = box.top + box.height / 2;
        return {
          control: nameOf(control),
          height: Math.round(box.height),
          middle: check(control, x, y),
          above: check(control, x, y - 21),
          below: check(control, x, y + 21),
        };
      });
    },
    { selector: controls },
  );

export const table = (rows: ReadonlyArray<Touched>) =>
  rows
    .map((row) =>
      [
        row.control.padEnd(48),
        String(row.height).padStart(3),
        row.middle,
        row.above,
        row.below,
      ].join(" | "),
    )
    .join("\n");

export const missed = (rows: ReadonlyArray<Touched>) =>
  rows.filter((row) =>
    [row.middle, row.above, row.below].some((hit) => hit.startsWith("MISS") || hit === "none"),
  );
