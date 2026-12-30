import * as Duration from "effect/Duration";
import * as Schedule from "effect/Schedule";

export const foregroundWait = Duration.seconds(30);
export const defaultTimeout = 300;
export const maxTimeout = 3600;
export const shownLimit = 30000;
export const callMargin = Duration.seconds(10);
export const stopWait = Duration.seconds(2);
export const deadWait = Duration.seconds(5);
export const pollGone = Duration.millis(50);
export const watchPoll = Duration.seconds(1);
export const launchBound = Duration.seconds(10);
export const jobCallTimeout = Duration.seconds(30);
export const jobRetry = Schedule.concat(
  Schedule.spaced(Duration.seconds(5)).pipe(Schedule.upTo({ times: 60 })),
  Schedule.spaced(Duration.seconds(60)),
);
export const resumeWait = Duration.sum(
  launchBound,
  Duration.sum(Duration.times(jobCallTimeout, 2), Duration.seconds(5)),
);
export const deleteWait = Duration.minutes(2);
export const liveLines = 6;
export const liveWidth = 200;
export const liveWindow = 65536;
export const livePoll = Duration.seconds(1);
