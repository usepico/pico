import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { TabPlace } from "@usepico/ui/client";

it.effect("keeps nothing and finds nothing in a shell that provides no service", () =>
  Effect.gen(function* () {
    const place = yield* TabPlace;
    yield* place.keep({ top: 900 });
    expect(yield* place.last).toBeNull();
  }),
);
