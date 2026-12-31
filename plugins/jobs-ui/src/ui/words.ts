import type { DaemonFailed } from "@usepico/ui/client";

export const failedLine = (verb: string, failed: DaemonFailed) =>
  failed._tag === "Offline"
    ? `Could not ${verb}: pico is not reachable (${failed.reason})`
    : `Could not ${verb}: ${failed.message}`;
