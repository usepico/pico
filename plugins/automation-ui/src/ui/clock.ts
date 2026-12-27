import * as Clock from "effect/Clock";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as Subscription from "effect/ui/Subscription";

export type Period = "1 second" | "10 seconds";

// The current time once, when the page starts, and then each period for a page that shows how long something
// has run or when it is due. A page that shows neither asks for no period, so nothing ticks for it.
export const ticks = <Msg>(period: Period | null, ticked: (now: number) => Msg) => [
  Subscription.make("start", Stream.fromEffect(Clock.currentTimeMillis).pipe(Stream.map(ticked))),
  period === null
    ? null
    : Subscription.make("clock", period, (every) =>
        Stream.fromEffect(Clock.currentTimeMillis).pipe(
          Stream.repeat(Schedule.spaced(every)),
          Stream.map(ticked),
        ),
      ),
];
