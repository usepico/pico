import * as Duration from "effect/Duration";
import * as Schedule from "effect/Schedule";

export const shownLimit = 30_000;
export const startTimeout = Duration.minutes(1);
export const callTimeout = Duration.seconds(30);
export const longestWait = 86_400;
export const retryPace = Schedule.concat(
  Schedule.spaced(Duration.seconds(5)).pipe(Schedule.upTo({ times: 60 })),
  Schedule.spaced(Duration.seconds(60)),
);
export const deleteWait = Duration.sum(callTimeout, Duration.seconds(5));
