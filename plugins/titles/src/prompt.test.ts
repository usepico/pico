import { describe, expect, it } from "@effect/vitest";
import { requestText, titleFrom } from "./api.ts";

const lengths = (title: string) => [
  title.length,
  Array.from(title).length,
  [...new Intl.Segmenter().segment(title)].length,
];

describe("titleFrom", () => {
  it("is the first line with text once quotes and Markdown around it are gone", () => {
    expect(titleFrom('"Login timeouts"')).toBe("Login timeouts");
    expect(titleFrom("「登录超时」")).toBe("登录超时");
    expect(titleFrom("\n  \n## Login timeouts\nsecond line")).toBe("Login timeouts");
    expect(titleFrom("**Login timeouts**")).toBe("Login timeouts");
    expect(titleFrom("- Login timeouts")).toBe("Login timeouts");
    expect(titleFrom("> 1. Login timeouts")).toBe("Login timeouts");
    expect(titleFrom("```\nLogin timeouts\n```")).toBe("Login timeouts");
    expect(titleFrom("`Login timeouts`")).toBe("Login timeouts");
  });

  it("leaves what is inside the line alone", () => {
    expect(titleFrom("Why `snake_case` and *args* fail")).toBe("Why `snake_case` and *args* fail");
    expect(titleFrom("`a` and `b`")).toBe("`a` and `b`");
    expect(titleFrom("Fix __init__ of user_name")).toBe("Fix __init__ of user_name");
  });

  it("is null for an answer without text", () => {
    expect(titleFrom("  \n\t")).toBeNull();
    expect(titleFrom('""\n```\n```')).toBeNull();
  });

  it("is at most 60 characters however they are counted, and never ends in half an emoji", () => {
    for (const unit of ["a", "登", "🔑", "👨‍👩‍👧‍👦", "e\u0301"]) {
      const title = titleFrom(`${unit.repeat(300)}\nsecond line`) ?? "";
      expect(Math.max(...lengths(title))).toBeLessThanOrEqual(60);
      expect(title.isWellFormed()).toBe(true);
      expect(title.replaceAll(unit, "")).toBe("");
    }
    expect(titleFrom("a".repeat(60))).toBe("a".repeat(60));
  });
});

describe("requestText", () => {
  it("holds 2,000 characters of each message, cut between characters", () => {
    const sent = requestText({ text: "🔑".repeat(3_000), images: 0 }, "x".repeat(5_000));
    const [user, assistant] = [
      /<user-message>\n(.*)\n<\/user-message>/su,
      /<assistant-message>\n(.*)\n<\/assistant-message>/su,
    ].map((tag) => tag.exec(sent)?.[1] ?? "");
    expect(user?.length).toBe(2_000);
    expect(user?.isWellFormed()).toBe(true);
    expect(assistant?.length).toBe(2_000);
  });

  it("says that a message of images only was one", () => {
    expect(requestText({ text: " \n", images: 1 }, "Done")).toContain(
      "[The message was an image.]",
    );
    expect(requestText({ text: "", images: 3 }, "Done")).toContain("[The message was 3 images.]");
  });
});
