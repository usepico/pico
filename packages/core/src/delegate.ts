import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { Delegate } from "@pico/plugin-api";

export const delegate = Context.make(
  Delegate,
  Delegate.of({ call: () => Effect.die("Delegate.call arrives with the Delegate PR") }),
);
