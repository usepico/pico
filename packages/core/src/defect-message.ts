import * as Formatter from "effect/Formatter";

const unprintable = "a defect that cannot be printed";

// Error.message is typed string, but a getter on a subclass can return anything.
const candidate = (defect: unknown): unknown =>
  typeof defect === "string"
    ? defect
    : defect instanceof Error
      ? defect.message
      : Formatter.format(defect);

export const defectMessage = (defect: unknown): string => {
  try {
    const text = candidate(defect);
    return typeof text === "string" ? text : unprintable;
  } catch {
    return unprintable;
  }
};
