import { describe, expect, it } from "@effect/vitest";
import { memo } from "./memo.ts";

const counting = (entries: number, characters: number) => {
  let computed = 0;
  const get = memo(
    { entries, characters },
    (text: string) => ({ text, n: ++computed }),
    (text) => text,
  );
  return { get, computed: () => computed };
};

describe("memo", () => {
  it("keeps entries until their keys together pass the character limit, then drops the oldest", () => {
    const { get } = counting(100, 10);
    const a = get("aaaa");
    const b = get("bbbb");
    expect(get("aaaa")).toBe(a);
    expect(get("bbbb")).toBe(b);
    get("cccc");
    expect(get("bbbb")).toBe(b);
    expect(get("aaaa")).not.toBe(a);
  });

  it("counts a key once however often it is read", () => {
    const { get, computed } = counting(100, 10);
    const a = get("aaaa");
    const b = get("bbbb");
    for (let n = 0; n < 5; n++) get("aaaa");
    const c = get("cc");
    expect([get("aaaa"), get("bbbb"), get("cc")]).toStrictEqual([a, b, c]);
    expect(computed()).toBe(3);
  });

  it("gives back the length of a key it dropped", () => {
    const { get } = counting(100, 10);
    const a = get("aaaaaa");
    const b = get("bbbbbb");
    const c = get("cccc");
    expect(get("bbbbbb")).toBe(b);
    expect(get("cccc")).toBe(c);
    expect(get("aaaaaa")).not.toBe(a);
  });

  it("keeps the newest entry when its key alone passes the limit, until another entry comes", () => {
    const { get, computed } = counting(100, 10);
    const first = get("a".repeat(30));
    expect(get("a".repeat(30))).toBe(first);
    expect(computed()).toBe(1);
    const second = get("b".repeat(30));
    expect(get("b".repeat(30))).toBe(second);
    expect(get("a".repeat(30))).not.toBe(first);
  });

  it("keeps at most the entry limit however short the keys are", () => {
    const { get } = counting(3, 1000);
    const first = get("a");
    get("b");
    const third = get("c");
    expect(get("c")).toBe(third);
    get("d");
    expect(get("a")).not.toBe(first);
  });
});
