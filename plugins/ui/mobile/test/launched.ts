// The app's front end over a phone shell and a device store, with its connection states.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { type ConnectionState, ConnectionStatus } from "@usepico/ui-page/api";
import type { PairingOffer } from "@usepico/devices/api";
import { type OpenRequest, PlaceStore, pairThrough, shownTabs } from "@usepico/ui-page/front-end";
import { deviceDbAt } from "@usepico/ui-page/testing";
import { FrontEnd } from "@usepico/ui-mobile/front-end";
import { StackStore } from "@usepico/ui-mobile/stack-store";
import { Saved, WhichPico } from "@usepico/ui-mobile/which-pico";

type Shell = Parameters<typeof WhichPico.layer>[0];

// One turn of the event loop, in which sockets deliver what has arrived.
const turn = Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));

// Moves the test clock on a second at a time, letting other fibers and sockets run in between, until
// take ends.
const advancing = <A, E, R>(take: Effect.Effect<A, E, R>) =>
  Effect.raceFirst(take, TestClock.adjust("1 second").pipe(Effect.andThen(turn), Effect.forever));

export const deviceStore = Layer.build(deviceDbAt());

export const isConnected = (state: ConnectionState) => state._tag === "Connected";
export const isDisconnected = (state: ConnectionState) => state._tag === "Disconnected";

// Pairs the phone with the pico the way the app's own page does, and keeps the pairing as the app keeps it for the host.
export const pairedWith = (
  phone: { readonly keychain: { saved: string | undefined } },
  pico: { readonly offer: Effect.Effect<PairingOffer> },
) =>
  Effect.gen(function* () {
    const { secret, ...route } = yield* pico.offer;
    const credential = yield* pairThrough(route, { secret, deviceName: "test phone" });
    phone.keychain.saved = yield* Schema.encodeEffect(Saved)({
      _tag: "Paired",
      ...route,
      ...credential,
    });
  });

export const whichPico = (shell: Shell) =>
  Effect.map(Layer.build(WhichPico.layer(shell)), (context) => Context.get(context, WhichPico));

export const launched = (
  shell: Shell,
  store: Effect.Success<typeof deviceStore>,
  // The ui module of acme/todo, which the page has.
  todoModule?: unknown,
) =>
  Effect.gen(function* () {
    const which = yield* whichPico(shell);
    const pico = yield* which.now;
    if (pico._tag === "None" || pico._tag === "Unreadable")
      return yield* Effect.die(`the app shows no pico: ${pico._tag}`);
    const context = yield* Layer.build(
      FrontEnd({
        pico,
        shell,
        store: Layer.succeedContext(store),
        content: {
          id: "aaaaaaaaaaaa",
          plugins:
            todoModule === undefined
              ? []
              : [{ package: "@acme/todo", entry: "todo.js", id: "todo" }],
        },
        importEntry: () => Effect.succeed(todoModule),
        requests: yield* Queue.unbounded<OpenRequest>(),
        tabs: yield* shownTabs,
      }).pipe(Layer.provide(Layer.succeed(WhichPico, which))),
    );
    const states = yield* Queue.unbounded<ConnectionState>();
    yield* Context.get(
      context,
      ConnectionStatus,
    )({}).pipe(
      Stream.runForEach((state) => Queue.offer(states, state)),
      Effect.provideContext(context),
      Effect.forkScoped,
    );
    const until = (check: (state: ConnectionState) => boolean) =>
      advancing(Queue.take(states).pipe(Effect.repeat({ until: check })));
    return {
      until,
      which,
      stack: Context.get(context, StackStore),
      places: Context.get(context, PlaceStore),
    };
  });
