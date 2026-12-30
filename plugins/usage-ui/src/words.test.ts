import { describe, expect, it } from "@effect/vitest";
import { dollars, tokens } from "@usepico/usage-ui/words";

describe("the words of the usage panel", () => {
  it("writes token counts as whole numbers with group separators", () => {
    expect([0, 640, 3100, 181000, 1234567].map(tokens)).toStrictEqual([
      "0",
      "640",
      "3,100",
      "181,000",
      "1,234,567",
    ]);
  });

  it("writes two decimals from one cent up, and two significant digits below it, and never a bare $0.00 for a fraction of a cent", () => {
    expect([0.01, 0.0349, 0.09, 12.5, 1234.567].map(dollars)).toStrictEqual([
      "$0.01",
      "$0.03",
      "$0.09",
      "$12.50",
      "$1234.57",
    ]);
    expect([0.0042, 0.000031, 0.0000043, 0.00999].map(dollars)).toStrictEqual([
      "$0.0042",
      "$0.000031",
      "$0.0000043",
      "$0.01",
    ]);
    expect(dollars(0)).toBe("$0.00");
  });
});
