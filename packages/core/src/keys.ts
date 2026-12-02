import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { Keys } from "@pico/plugin-api";

export const keys = Context.make(
  Keys,
  Keys.of({ changed: () => Effect.die("Keys.changed arrives with the RPC PR") }),
);
