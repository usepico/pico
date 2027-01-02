import { describe, expect, it } from "@effect/vitest";
import { Scrolled } from "@usepico/files-ui/api";

describe("Scrolled", () => {
  it("gives the top that a view emitted, and nothing for a detail that is not a finite number", () => {
    const heard: Array<number | undefined> = [];
    const parent = new EventTarget();
    const child = Object.assign(new EventTarget(), { parent });
    parent.addEventListener(Scrolled.name, (event) => heard.push(Scrolled.topOf(event)));
    child.addEventListener(Scrolled.name, (event) =>
      parent.dispatchEvent(new CustomEvent(event.type, { detail: (event as CustomEvent).detail })),
    );
    Scrolled.emit(child as unknown as Element, 640);
    Scrolled.emit(child as unknown as Element, Number.NaN);
    child.dispatchEvent(new CustomEvent(Scrolled.name, { detail: "12" }));
    expect(heard).toStrictEqual([640, undefined, undefined]);
  });
});
