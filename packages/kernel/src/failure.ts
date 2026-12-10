import type { Outcome } from "@pico/kernel-api";

export type Failure = Extract<Outcome, { readonly _tag: "Failure" }>;

export const failure = (code: Failure["code"], message: string): Failure => ({
  _tag: "Failure",
  code,
  message,
});

export const issueOf = (error: { readonly message: string }): string =>
  error.message.replaceAll(/\s*\n\s*/gu, " ");
