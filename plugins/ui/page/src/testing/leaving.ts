import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Leaving } from "../service/leaving.ts";

// A page that never goes.
export const staying = Layer.succeed(Leaving, Leaving.of({ run: () => Effect.void }));
