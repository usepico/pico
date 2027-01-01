import { describe, expect, it } from "vitest";
import { isWhole } from "@usepico/pdf-ui/testing";

describe("the end of a PDF", () => {
  it.each([
    ["at the end", "%PDF-1.7\nx\n%%EOF", true],
    ["before zeros that fill up the file", `%PDF-1.7\n%%EOF\n${"\0".repeat(5000)}`, true],
    ["before a few bytes of another program", `%PDF-1.7\n%%EOF\n${"x".repeat(900)}`, true],
    ["only of its first part", `%PDF-1.7\n%%EOF\n${"x".repeat(3000)}`, false],
    [
      "before an object of a change that is cut",
      "%PDF-1.7\n%%EOF\n12 0 obj\n<< /Type /Page",
      false,
    ],
    [
      "before such an object with other white space",
      "%PDF-1.7\n%%EOF\n12  0\tobj\n<< /Type",
      false,
    ],
    ["after a change", "%PDF-1.7\n%%EOF\n12 0 obj\n<<>>\nendobj\n%%EOF\n", true],
    ["nowhere", "%PDF-1.7\nx", false],
    ["in no byte", "", false],
  ])("%s", (_where, content, found) => {
    expect(isWhole(new TextEncoder().encode(content))).toBe(found);
  });
});
