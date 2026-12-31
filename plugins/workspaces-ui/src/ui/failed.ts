import type { DaemonFailed } from "@usepico/ui/client";

export const failedText = (failed: DaemonFailed) =>
  failed._tag === "Failed" ? failed.message : failed.reason;

// An action that no plugin that is on defines.
export const isMissing = (failed: DaemonFailed) =>
  failed._tag === "Failed" && failed.invalid === true;
