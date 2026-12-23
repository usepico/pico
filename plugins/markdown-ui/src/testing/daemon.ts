import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { Daemon } from "@usepico/ui/client";

// markdown-ui reaches no daemon.
export const noDaemon = Layer.succeed(Daemon, {
  call: () => Effect.die("markdown-ui calls no action"),
  subscribe: () => Stream.die("markdown-ui follows no action"),
});
