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
// Commands are stopped at once, so the slowest path is one command: wait for its wrapper to start,
// stop it, wait for it to die.
export const deleteWait = Duration.sum(
  Duration.sum(launchBound, Duration.sum(stopWait, deadWait)),
  Duration.seconds(30),
);
