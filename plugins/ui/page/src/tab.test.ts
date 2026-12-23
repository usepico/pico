import { describe, expect, it } from "@effect/vitest";
import { identityOf } from "@usepico/ui-page/tab";

describe("where Layout.open puts a tab", () => {
  it("is the same tab when the Feature and props are the same, whatever the order of the props' keys", () => {
    expect(identityOf({ feature: "f", props: { a: 1, b: { c: 2, d: [3] } } })).toBe(
      identityOf({ feature: "f", props: { b: { d: [3], c: 2 }, a: 1 } }),
    );
    expect(identityOf({ feature: "f", props: { id: "1" } })).not.toBe(
      identityOf({ feature: "g", props: { id: "1" } }),
    );
  });
});
