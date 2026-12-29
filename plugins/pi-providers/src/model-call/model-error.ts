import * as Duration from "effect/Duration";
import * as AIError from "@oh-my-pi/pi-ai/error";
import type { AssistantMessage } from "@oh-my-pi/pi-ai/types";
import { stripRawHttpRequestDiagnostics } from "@oh-my-pi/pi-ai/utils/http-inspector";
import { extractProviderRetryHint } from "@oh-my-pi/pi-ai/utils/retry-after";
import type { ModelError } from "@usepico/models/api";

const longestWait = Duration.minutes(1);

const rejected = (message: string, status: number | undefined): ModelError =>
  status === undefined ? { _tag: "Rejected", message } : { _tag: "Rejected", message, status };

export const transientError = (
  message: string,
  after: number | undefined,
  status?: number,
): ModelError => {
  if (after === undefined) return { _tag: "Transient", message };
  const wait = Duration.millis(after);
  return Duration.isGreaterThan(wait, longestWait)
    ? rejected(
        `${message} (the provider asks to wait ${Duration.format(wait)} before the next try; pico retries only after waits up to ${Duration.format(longestWait)})`,
        status,
      )
    : { _tag: "Transient", message, after };
};

export const modelErrorOf = (
  failure: AssistantMessage,
  contextWindow: number | undefined,
  after: number | undefined,
): ModelError => {
  const message = stripRawHttpRequestDiagnostics(failure.errorMessage ?? failure.stopReason);
  if (AIError.isContextOverflow(failure, contextWindow)) return { _tag: "Overflow", message };
  const status = failure.errorStatus;
  // pi-ai counts a 409 as no transient status; pico/pi-providers does, as its retry guard does.
  const transient =
    status === 409 ||
    (AIError.is(failure.errorId, AIError.Flag.Transient) &&
      (status === undefined || AIError.isTransientStatus(status)));
  return transient
    ? transientError(
        message,
        after ?? extractProviderRetryHint(failure.provider, failure.errorMessage),
        status,
      )
    : rejected(message, status);
};
