import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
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

  it.effect("subscribes by name to the stream query of a plugin in a plugin directory", () =>
    Effect.gen(function* () {
      const home = yield* homeWith({ user: { probe } });
      const { client } = yield* hosted(home);
      expect(
        yield* Stream.runCollect(client.subscribe("probe_ticks", { after: 2, until: 4 })),
      ).toStrictEqual([{ n: 3 }, { n: 4 }]);
      expect(yield* client.call("probe_ticks", { after: 2, until: 4 })).toStrictEqual({
        _tag: "Failure",
        code: "invalid",
        message: "probe_ticks is a stream query, which a client subscribes to; nothing can call it",
      });
    }),
  );
});
