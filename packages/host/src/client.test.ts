import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { homeWith } from "../test/boot.ts";
import { hosted, probe } from "../test/hosted.ts";

describe("Host.Client", () => {
  it.effect(
    "calls by name the host's actions that the model never sees, and names the closest one for a typo",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({ user: { probe } });
        const { client, report } = yield* hosted(home);
        expect(yield* client.call("plugins_list", {})).toStrictEqual({
          _tag: "Success",
          output: { ...report, restartPending: false },
        });
        expect(yield* client.call("plugns_list", {})).toStrictEqual({
          _tag: "Failure",
          code: "invalid",
          message: "unknown action plugns_list; closest: plugins_list",
        });
      }),
  );
});
