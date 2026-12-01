import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Transcript } from "@pico/plugin-api";
import { Store } from "./store.ts";

export const transcript = Layer.effect(
  Transcript,
  Effect.map(Store, (store) =>
    Transcript.of({
      read: (session, options) => Effect.orDie(store.read(session, options)),
      follow: () => Effect.die("Transcript.follow arrives with the follow PR"),
    }),
  ),
);
