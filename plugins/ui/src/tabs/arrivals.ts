import * as Context from "effect/Context";
import * as Stream from "effect/Stream";

export const Arrivals = Context.Reference<Stream.Stream<unknown>>("pico/ui/Arrivals", {
  defaultValue: () => Stream.empty,
});
