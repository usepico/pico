import { expect, it } from "@effect/vitest";
import { BAR_HEIGHT, barRoom } from "@usepico/ui-mobile/bar-geometry";
import { styles } from "@usepico/ui-mobile/shell";

it("keeps the page clear of the whole bar, with a gap above it", () => {
  const [fixed] = [...barRoom.matchAll(/(\d+)px/gu)].map(([, px]) => Number(px));
  expect(fixed).toBeGreaterThan(BAR_HEIGHT);
  expect(styles).toContain(`--pico-bar-height: ${barRoom}`);
});
