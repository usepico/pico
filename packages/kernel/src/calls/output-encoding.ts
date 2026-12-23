import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { AnyAction } from "@usepico/kernel-api";
import { issueOf } from "../failure.ts";

const isJson = Schema.is(Schema.Json);

export const encodeOutput = (
  action: AnyAction,
  value: unknown,
): Effect.Effect<Schema.Json, string> =>
  Schema.encodeUnknownEffect(action.output)(value).pipe(
    Effect.mapError((error) => `does not match its output schema: ${issueOf(error)}`),
    Effect.filterOrFail(isJson, () => "JSON cannot represent, such as NaN or Infinity"),
  );
