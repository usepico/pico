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
    bootStep: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({ ...common, state: Schema.Literal("stopping"), pid: Schema.Int }),
  Schema.Struct({ ...common, state: Schema.Literal("backoff"), nextLaunchInMs: Schema.Int }),
  Schema.Struct({ ...common, state: Schema.Literal("stopped") }),
]);
export type SupervisorStatus = typeof SupervisorStatus.Type;
