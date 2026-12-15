import { ActionFailed, Denied, Invalid, type Outcome, Timeout } from "@usepico/kernel-api";

export type Failure = Extract<Outcome, { readonly _tag: "Failure" }>;

export const failure = (code: Failure["code"], message: string): Failure => ({
  _tag: "Failure",
  code,
  message,
});

export const issueOf = (error: { readonly message: string }): string =>
  error.message.replaceAll(/\s*\n\s*/gu, " ");

export const failedFor = {
  failed: (message: string) => ActionFailed.failed(message),
  invalid: (message: string) => new ActionFailed({ reason: new Invalid({ message }) }),
  denied: (message: string) => new ActionFailed({ reason: new Denied({ message }) }),
  timeout: (message: string) => new ActionFailed({ reason: new Timeout({ message }) }),
};
