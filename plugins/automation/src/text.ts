import type * as Schema from "effect/Schema";

export const oneLineLimit = 200;

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;

// Runs of whitespace and line breaks become one space. A longer text is cut to end in "…" within the limit.
export const oneLine = (text: string) => {
  const line = text.replace(/\s+/gu, " ").trim();
  if (line.length <= oneLineLimit) return line;
  const end = oneLineLimit - 1;
  const kept = isHighSurrogate(line.charCodeAt(end - 1)) ? end - 1 : end;
  return `${line.slice(0, kept).trimEnd()}…`;
};

const isRecord = (value: Schema.Json): value is { readonly [key: string]: Schema.Json } =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const errorLine = (error: Schema.Json) => {
  if (typeof error === "string") return oneLine(error);
  const message = isRecord(error) ? error["message"] : undefined;
  return oneLine(
    typeof message === "string" && message.trim() !== "" ? message : JSON.stringify(error),
  );
};
