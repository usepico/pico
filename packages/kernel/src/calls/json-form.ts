import * as Result from "effect/Result";
import type * as Schema from "effect/Schema";

type Put = (json: Schema.Json) => void;

type Step =
  | { readonly _tag: "Visit"; readonly value: unknown; readonly put: Put }
  | { readonly _tag: "Leave"; readonly value: object };

const unrepresentable = "it holds a value JSON cannot represent, such as NaN or Infinity";
const circular = "it holds a circular reference, which JSON cannot represent";

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" &&
  value !== null &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));

const field =
  (target: object, key: PropertyKey): Put =>
  (json) => {
    Object.defineProperty(target, key, {
      value: json,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  };

export const jsonForm = (value: unknown): Result.Result<Schema.Json, string> => {
  let form: Schema.Json = null;
  const path = new Set<object>();
  const steps: Array<Step> = [{ _tag: "Visit", value, put: (json) => (form = json) }];
  for (let step = steps.pop(); step !== undefined; step = steps.pop()) {
    if (step._tag === "Leave") {
      path.delete(step.value);
      continue;
    }
    const { value: visited, put } = step;
    if (visited === null || typeof visited === "string" || typeof visited === "boolean") {
      put(visited);
      continue;
    }
    if (typeof visited === "number") {
      if (!Number.isFinite(visited)) return Result.fail(unrepresentable);
      put(visited);
      continue;
    }
    if (!Array.isArray(visited) && !isRecord(visited)) return Result.fail(unrepresentable);
    if (path.has(visited)) return Result.fail(circular);
    path.add(visited);
    steps.push({ _tag: "Leave", value: visited });
    const target: object = Array.isArray(visited) ? Array.from({ length: visited.length }) : {};
    put(target as Schema.Json);
    const items: ReadonlyArray<readonly [PropertyKey, unknown]> = Array.isArray(visited)
      ? [...visited.entries()]
      : Object.entries(visited).filter(([, item]) => item !== undefined);
    for (const [key, item] of items.toReversed())
      steps.push({ _tag: "Visit", value: item, put: field(target, key) });
  }
  return Result.succeed(form);
};
