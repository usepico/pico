import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ConnectionId, serverDial, serverIdOf } from "@usepico/relay-channel";
import { relayUrl } from "@usepico/relay-channel/route";
import { dialByHand } from "../test/by-hand.ts";
import { dialRaw } from "../test/raw-socket.ts";
import { relayContract } from "../test/relay-contract.ts";
import { newRoute } from "../test/server-end.ts";
import { serveInWrangler } from "../test/wrangler.ts";

relayContract("the relay in workerd, under wrangler dev", serveInWrangler);

// workerd evicts an object 10 seconds after its last event, and never while a timer of it runs.
const longEnoughToEvict = "15 seconds";

it.live(
  "a relay that workerd evicted and built again still routes, and knows who had left",
  () =>
    Effect.gen(function* () {
      const { url } = yield* serveInWrangler;
      const route = newRoute(url);
      const id = (name: string) => ConnectionId.make(name);
      const dial = (name: string) => ({
        url: relayUrl(url, serverIdOf(route.routeSecret), {
          role: "client",
          connectionId: id(name),
        }),
      });
      const idle = yield* dialByHand(serverDial(route));
      yield* idle.next;
      const waiting = yield* dialByHand(dial("waiting"));
      const silent = yield* dialByHand(dial("silent"));
      yield* (yield* dialRaw(serverDial(route, id("silent")))).close;
      assert.strictEqual(yield* silent.closed, 1012);
      const served = yield* dialRaw(dial("served"));
      const data = yield* dialRaw(serverDial(route, id("served")));
      assert.strictEqual(yield* idle.closed, 1011);

      const control = yield* dialRaw(serverDial(route));
      const synced = yield* control.control;
      assert(synced.type === "sync");
      assert.sameMembers([...synced.connectionIds], [id("waiting"), id("served")]);
      yield* Effect.sleep(longEnoughToEvict);
      yield* served.send("to the server");
      assert.strictEqual(yield* data.next, "to the server");
      yield* data.send("to the client");
      assert.strictEqual(yield* served.next, "to the client");

      assert.strictEqual(yield* waiting.closed, 1012, "only a rebuilt relay closes it");
      assert.deepStrictEqual(yield* control.control, {
        type: "disconnected",
        connectionId: id("waiting"),
      });
      yield* silent.send("close", new Uint8Array([3, 232]));
      yield* silent.hungUp;
      yield* served.close;
      assert.deepStrictEqual(yield* control.control, {
        type: "disconnected",
        connectionId: id("served"),
      });
    }),
  180_000,
);
