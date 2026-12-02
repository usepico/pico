import * as JsonPointer from "effect/JsonPointer";
import type { Rule } from "@pico/plugin-api";

const resolve = (root: unknown, pointer: string): unknown => {
  if (pointer === "") return root;
  let current = root;
  for (const token of pointer.slice(1).split("/")) {
    const key = JsonPointer.unescapeToken(token);
    if (current === null || typeof current !== "object") return undefined;
    const present = Array.isArray(current)
      ? /^(?:0|[1-9]\d*)$/u.test(key) && Number(key) < current.length
      : Object.hasOwn(current, key);
    if (!present) return undefined;
    current = Reflect.get(current, key);
  }
  return current;
};

export const matches = (rule: Rule, root: unknown): boolean => {
  switch (rule._tag) {
    case "And":
      return rule.rules.every((inner) => matches(inner, root));
    case "Or":
      return rule.rules.some((inner) => matches(inner, root));
    case "Not":
      return !matches(rule.rule, root);
    case "Eq":
      return resolve(root, rule.target) === rule.is;
    case "Regex": {
      const value = resolve(root, rule.target);
      return typeof value === "string" && new RegExp(rule.regex, rule.flags).test(value);
    }
    case "Exists":
      return resolve(root, rule.target) !== undefined;
    case "Some": {
      const value = resolve(root, rule.target);
      return Array.isArray(value) && value.some((element) => matches(rule.rule, element));
    }
    case "Every": {
      const value = resolve(root, rule.target);
      return Array.isArray(value) && value.every((element) => matches(rule.rule, element));
    }
  }
};
