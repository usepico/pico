import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import * as Html from "effect/ui/html/Html";
import { FooterView, footerTypes } from "../../api.ts";
import { userClock } from "./clock.ts";
import styles from "./footer.module.css";

class Today extends Query.StreamService<Today>()("pico/conversation-ui/Today", {
  args: {},
  success: Schema.Finite,
  error: Schema.Never,
}) {}

const minute = 60_000;

// The time now at the start and at each change of the day, one stream for every footer. It looks at least
// once a minute, as a timer set before the computer slept fires late.
const today = Stream.concat(
  Stream.fromEffect(Clock.currentTimeMillis),
  Stream.fromEffectRepeat(
    Clock.currentTimeMillis.pipe(
      Effect.flatMap((now) =>
        Effect.sleep(Math.min(minute, userClock.untilNextDay(now))).pipe(
          Effect.andThen(Clock.currentTimeMillis),
        ),
      ),
    ),
  ),
).pipe(Stream.changesWith((a, b) => userClock.dayOf(a) === userClock.dayOf(b)));

const todays = Today.toLayer(Effect.succeed(() => today));

const View = FooterView(footerTypes.time);

const TimeView = Html.component({
  name: "FooterTime",
  props: View.props,
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { today: { query: Today, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const { at } = h.props;
    const now = AsyncResult.value(h.queries.today);
    if (Option.isNone(now)) return h.span;
    const full = userClock.full(at);
    return h.time
      .class(styles.time)
      .attrs({
        "data-testid": "conversation-ui/footer-time",
        datetime: DateTime.formatIso(DateTime.makeUnsafe(at)),
        "aria-label": full,
        "data-full": full,
      })
      .children(userClock.when(at, now.value));
  },
});

export const timeView = View.toLayer(TimeView).pipe(Layer.provide(todays));
