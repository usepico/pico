import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Actions } from "@usepico/kernel-api";
import { SessionsApi } from "@usepico/sessions/api";
import type { SessionId } from "@usepico/transcript/api";

// Without pico/sessions every session is a root; a session whose parent cannot be looked up counts as a child.
export const isRoot = (session: SessionId) =>
  Effect.gen(function* () {
    const parent = yield* Actions.find(SessionsApi.actions.parent);
    if (Option.isNone(parent)) return true;
    return yield* parent.value({ session }).pipe(
      Effect.map((found) => found === null),
      Effect.catchCause(() => Effect.succeed(false)),
    );
  });
