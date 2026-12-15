import * as Duration from "effect/Duration";

export const foregroundWait = Duration.seconds(30);
export const defaultTimeout = 300;
export const maxTimeout = 3600;
export const shownLimit = 30000;
export const callMargin = Duration.seconds(10);
export const stopWait = Duration.seconds(2);
export const watchPoll = Duration.seconds(1);
export const jobCallTimeout = Duration.seconds(30);
export const jobRetry = { every: Duration.seconds(5), times: 60 };
