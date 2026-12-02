import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { Transcript } from "@pico/plugin-api";
import type { Store } from "./store.ts";

export const transcriptOf = (store: Store["Service"]): Context.Context<Transcript> =>
  Context.make(
    Transcript,
    Transcript.of({
      read: (session, options) => Effect.orDie(store.read(session, options)),
      follow: () => Effect.die("Transcript.follow arrives with the follow PR"),
    }),
  );
