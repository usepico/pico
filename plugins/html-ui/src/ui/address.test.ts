import { expect, it } from "vitest";
import { externalAddress } from "./address.ts";

it("gives the address of a link the user's browser may open, and null for any other", () => {
  expect(
    [
      "https://example.com/a?b=1#c",
      "http://example.com/plain",
      "mailto:harbor@example.com",
      "   https://example.com/spaced",
      "file:///etc/hosts",
      "javascript:alert(1)",
      "acme:x",
      "./other.html",
      "//example.com/x",
      "",
    ].map(externalAddress),
  ).toStrictEqual([
    "https://example.com/a?b=1#c",
    "http://example.com/plain",
    "mailto:harbor@example.com",
    "https://example.com/spaced",
    null,
    null,
    null,
    null,
    null,
    null,
  ]);
});
