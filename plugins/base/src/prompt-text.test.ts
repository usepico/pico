import { expect, it } from "@effect/vitest";
import { promptText } from "@usepico/base/prompt-text";

it("gives the model LF line endings when the file has CRLF ones", () => {
  expect(promptText("# Rules\r\nBe brief.\r\nSay what you ran.\r\n")).toBe(
    "# Rules\nBe brief.\nSay what you ran.",
  );
});

it("drops the one newline that ends the file and keeps the text before it", () => {
  expect(promptText("# Rules\nBe brief.\n")).toBe("# Rules\nBe brief.");
  expect(promptText("# Rules\nBe brief.\n\n")).toBe("# Rules\nBe brief.\n");
  expect(promptText("# Rules\nBe brief.")).toBe("# Rules\nBe brief.");
});
