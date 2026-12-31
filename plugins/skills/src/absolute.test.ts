import { afterEach, expect, it, vi } from "vitest";

const absoluteIn = async (processValue: unknown) => {
  vi.resetModules();
  vi.stubGlobal("process", processValue);
  return (await import("@usepico/skills/api")).isSkillMentionId;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

it("accepts the path of any system where there is no process to ask, as in a browser", async () => {
  const absolute = await absoluteIn(undefined);
  expect(absolute("/Users/me/skills/harbor")).toBe(true);
  expect(absolute("C:\\Users\\me\\skills\\harbor")).toBe(true);
  expect(absolute("C:/Users/me/skills/harbor")).toBe(true);
  expect(absolute("skills/harbor")).toBe(false);
});

it("accepts only the / form on a system that is not Windows", async () => {
  const absolute = await absoluteIn({ platform: "darwin" });
  expect(absolute("/Users/me/skills/harbor")).toBe(true);
  expect(absolute("C:\\Users\\me\\skills\\harbor")).toBe(false);
});
