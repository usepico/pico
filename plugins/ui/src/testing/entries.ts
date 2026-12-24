import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { Entries } from "@usepico/ui/client";

// The entries of a device that holds none and hears from no pico/server.
export const noEntries = Layer.succeed(
  Entries,
  Entries.of({ of: () => Stream.never, latest: () => Stream.never, load: () => Stream.never }),
);
