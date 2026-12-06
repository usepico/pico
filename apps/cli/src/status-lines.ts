import type { SupervisorStatus } from "@pico/protocol";
import { durationText } from "./duration-text.ts";

const stateText = (status: SupervisorStatus): string => {
  switch (status.state) {
    case "up":
      return `up, pid ${status.pid}, ${status.url}, up for ${durationText(status.uptimeMs)}`;
    case "starting":
      return `starting, pid ${status.pid}`;
    case "stopping":
      return `stopping pid ${status.pid} for a restart`;
    case "backoff":
      return `backing off after a failure; the next launch is in ${durationText(status.nextLaunchInMs)}`;
    case "stopped":
      return "stopped on a config error; fix it, then run pico-agent daemon restart";
  }
};

const failureLines = (status: SupervisorStatus): ReadonlyArray<string> => {
  const failure = status.lastFailure;
  if (failure === null || status.state === "up") return [];
  return [
    `last failure: launch ${failure.launch}: ${failure.reason}`,
    ...failure.stderr
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => `  ${line}`),
  ];
};

const bootStepLines = (status: SupervisorStatus): ReadonlyArray<string> =>
  status.state === "starting" && status.bootStep !== null
    ? [`boot step: "${status.bootStep}"`]
    : [];

export const statusLines = (status: SupervisorStatus): ReadonlyArray<string> => [
  `supervisor: pid ${status.supervisorPid}`,
  `daemon: ${stateText(status)}`,
  ...bootStepLines(status),
  `launches: ${status.launch}, recent failures: ${status.crashesInWindow}${status.crashLoop ? ", a crash loop" : ""}`,
  ...failureLines(status),
];
