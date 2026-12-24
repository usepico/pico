import * as Effect from "effect/Effect";
import { ActionFailed, Invalid } from "@usepico/kernel-api";
import type { ModelRef } from "@usepico/models/api";
import { pi } from "../pi.ts";

export const inCatalog = (ref: ModelRef) =>
  Effect.flatMap(pi, ({ catalogModel }) => {
    const found = catalogModel(ref);
    return typeof found === "string"
      ? Effect.fail(new ActionFailed({ reason: new Invalid({ message: found }) }))
      : Effect.succeed(found);
  });
