import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Subscription from "effect/ui/Subscription";
import { Arrivals } from "@usepico/ui/client";
import { FileAt } from "../../schemas.ts";
import { Message } from "./message.ts";

const decodeAt = Schema.decodeUnknownOption(FileAt);

// The requests that reach the tab with a line to go to. A place that is not a line is ignored.
export const arrived = Subscription.make("arrivals", [], () =>
  Stream.unwrap(
    Effect.map(Effect.service(Arrivals), (arrivals) =>
      Stream.flatMap(arrivals, (at) =>
        Option.match(decodeAt(at), {
          onNone: () => Stream.empty,
          onSome: ({ line }) => Stream.make(Message.Arrived({ line })),
        }),
      ),
    ),
  ),
);
