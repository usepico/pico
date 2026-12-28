import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { type Client, world } from "./pico.ts";

export const check = "acme/ci/check";
export const nightly = { expression: "0 3 * * *", payload: () => ({ repo: "pico" }) };

// A time in January 2026 in the machine's time zone, which crons count in.
export const at = (day: number, hour: number, minute = 0, second = 0) =>
  DateTime.toDateUtc(
    DateTime.makeZonedUnsafe(
      { year: 2026, month: 1, day, hour, minute, second },
      { timeZone: DateTime.zoneMakeLocal(), adjustForTimeZone: true },
    ),
  );
export const runAt = (...due: Parameters<typeof at>) => `${check}@${at(...due).toISOString()}`;

type World = Effect.Success<ReturnType<typeof world>>;

// Runs a script on January 5 at 10:00.
export const scenario = (
  script: (
    scenario: World & { readonly jumpTo: (...to: Parameters<typeof at>) => Effect.Effect<void> },
  ) => Effect.Effect<void, never, Scope.Scope>,
) =>
  Effect.gen(function* () {
    const its = yield* world(at(5, 10).getTime());
    yield* script({ ...its, jumpTo: (...to) => its.moveTo(at(...to).getTime()) });
  }).pipe(Effect.scoped);

export const runs = ({ list }: Client) =>
  Effect.map(list({ automation: check }), (all) => all.map(({ id }) => id).toReversed());
