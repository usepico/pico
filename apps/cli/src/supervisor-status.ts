import * as Schema from "effect/Schema";

const Failure = Schema.Struct({
  launch: Schema.Int,
  reason: Schema.String,
  stderr: Schema.String,
});

const common = {
  supervisorPid: Schema.Int,
  home: Schema.String,
  daemonArgv: Schema.Array(Schema.String),
  launch: Schema.Int,
  restarts: Schema.Int,
  lastExit: Schema.NullOr(Schema.String),
  crashesInWindow: Schema.Int,
  crashLoop: Schema.Boolean,
  lastFailure: Schema.NullOr(Failure),
  readyTimeoutMs: Schema.Int,
  stopGraceMs: Schema.Int,
};

export const SupervisorStatus = Schema.Union([
  Schema.Struct({
    ...common,
    state: Schema.Literal("up"),
    pid: Schema.Int,
    url: Schema.String,
    uptimeMs: Schema.Int,
  }),
  Schema.Struct({
    ...common,
    state: Schema.Literal("starting"),
    pid: Schema.Int,
    bootStep: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
  Schema.Struct({ ...common, state: Schema.Literal("stopping"), pid: Schema.Int }),
  Schema.Struct({ ...common, state: Schema.Literal("backoff"), nextLaunchInMs: Schema.Int }),
  Schema.Struct({ ...common, state: Schema.Literal("stopped") }),
]);
export type SupervisorStatus = typeof SupervisorStatus.Type;

export const durationText = (millis: number): string => {
  const seconds = Math.floor(millis / 1000);
  if (seconds < 1) return `${millis}ms`;
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
};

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
  status.state === "starting" && typeof status.bootStep === "string"
    ? [`boot step: "${status.bootStep}"`]
    : [];

export const statusLines = (status: SupervisorStatus): ReadonlyArray<string> => [
  `supervisor: pid ${status.supervisorPid}`,
  `daemon: ${stateText(status)}`,
  ...bootStepLines(status),
  `launches: ${status.launch}, recent failures: ${status.crashesInWindow}${status.crashLoop ? ", a crash loop" : ""}`,
  ...failureLines(status),
];
