import * as Formatter from "effect/Formatter";

const errorMessage = (defect: unknown): string | undefined => {
  try {
    return defect instanceof Error ? defect.message : undefined;
  } catch {
    return undefined;
  }
};

export const defectMessage = (defect: unknown): string =>
  typeof defect === "string" ? defect : (errorMessage(defect) ?? Formatter.format(defect));
