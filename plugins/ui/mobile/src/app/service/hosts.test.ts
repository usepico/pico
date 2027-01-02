import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Query from "effect/ui/Query";
import { localRelay, picoBehind } from "@usepico/ui-page/testing/relay";
import {
  AskPairing,
  OpenSession,
  Pair,
  RemoveHost,
  SavePairing,
  ScanCode,
} from "@usepico/ui-mobile/api";
import { Hosts, type AppShell, neverAsked } from "@usepico/ui-mobile/hosts";
import { Saved } from "@usepico/ui-mobile/which-pico";

// The app's own page over a phone whose app keeps what it is given, and fails when it is told to.
const appShell = Effect.gen(function* () {
  const links = yield* Queue.unbounded<string>();
  const changed = yield* PubSub.unbounded<void>();
  const kept = {
    delivered: [] as Array<ReadonlyArray<string>>,
    undeliverable: false,
    added: [] as Array<string>,
    opened: [] as Array<readonly [string, string]>,
    broken: undefined as string | undefined,
    unremovable: undefined as string | undefined,
  };
  const shell: AppShell = {
    state: Effect.succeed({
      _tag: "Ready",
      current: null,
      hosts: [{ hostId: "a", name: "Harbor", hostName: "harbor", paired: true, relays: [] }],
      pending: null,
      bar: "none",
      sheet: false,
      form: false,
    }),
    changes: Stream.fromPubSub(changed),
    pairings: Effect.succeed({
      front: false,
      clock: { locale: "en-US", hour12: false, timeZone: "UTC" },
      pairings: [],
    }),
    unpair: () => Effect.void,
    online: Stream.empty,
    tell: () => Effect.void,
    openSession: (hostId, session) => Effect.sync(() => void kept.opened.push([hostId, session])),
    add: (pairing) =>
      Effect.suspend(() => {
        if (kept.broken !== undefined) return Effect.fail(kept.broken);
        kept.added.push(pairing);
        return Effect.void;
      }),
    rename: () => Effect.void,
    remove: () =>
      Effect.suspend(() =>
        kept.unremovable === undefined ? Effect.void : Effect.fail(kept.unremovable),
      ),
    restore: Effect.void,
    show: () => Effect.void,
    switchTo: () => Effect.void,
    openScreen: () => Effect.void,
    sheet: () => Effect.void,
    marks: (ids) =>
      Effect.suspend(() => {
        if (kept.undeliverable) return Effect.fail("the bridge is down");
        kept.delivered.push(ids);
        return Effect.void;
      }),
    close: Effect.void,
    closeForm: Effect.void,
    readAgain: Effect.void,
    startOver: Effect.void,
    scan: Effect.succeed("usepico://pair?offer=scanned"),
    deviceName: Effect.succeed("test phone"),
    links: Stream.fromQueue(links),
  };
  return {
    shell,
    kept,
    open: (link: string) => Queue.offer(links, link),
    change: PubSub.publish(changed, undefined),
  };
});

const served = (shell: AppShell) =>
  Effect.gen(function* () {
    const asked = yield* neverAsked;
    const context = yield* Layer.build(Hosts(shell, asked).pipe(Layer.provideMerge(Query.layer())));
    // The commands ask for the services of a page that they do not use here.
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
      Effect.provideContext(effect, context) as Effect.Effect<A, E>;
    return { context, asked, run };
  });

describe("the app's own page over the phone", () => {
  it.effect(
    "asks the app to switch to a host and open the session of it that the user tapped",
    () =>
      Effect.gen(function* () {
        const { shell, kept } = yield* appShell;
        const { context, run } = yield* served(shell);
        yield* run(Context.get(context, OpenSession)({ hostId: "host-a", session: "01S1" }));
        expect(kept.opened).toStrictEqual([["host-a", "01S1"]]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "pairs with the pico and gives the app the pairing as the host's own page will read it, with the token this phone got and the pico's name",
    () =>
      Effect.gen(function* () {
        const relay = yield* localRelay;
        const pico = yield* picoBehind(relay.url);
        const { shell, kept } = yield* appShell;
        const { context, run } = yield* served(shell);
        const pair = Context.get(context, Pair);
        yield* run(pair({ offer: yield* pico.offer, deviceName: "test phone" }));
        expect(kept.added).toHaveLength(1);
        const saved = yield* Schema.decodeUnknownEffect(Saved)(kept.added[0]);
        expect(saved._tag).toBe("Paired");
        expect((yield* pico.devices).map(({ name }) => name)).toStrictEqual(["test phone"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says that pico paired the phone when the app did not keep the host, and keeps the same pairing on a second try without a new link",
    () =>
      Effect.gen(function* () {
        const relay = yield* localRelay;
        const pico = yield* picoBehind(relay.url);
        const { shell, kept } = yield* appShell;
        const { context, run } = yield* served(shell);
        kept.broken = "the keychain is locked";
        const notKept = { _tag: "NotSaved", problem: "the keychain is locked" };
        expect(
          yield* Effect.flip(
            run(Context.get(context, Pair)({ offer: yield* pico.offer, deviceName: "test phone" })),
          ),
        ).toStrictEqual(notKept);
        expect(yield* Effect.flip(run(Context.get(context, SavePairing)({})))).toStrictEqual(
          notKept,
        );
        expect(kept.added).toStrictEqual([]);
        kept.broken = undefined;
        yield* run(Context.get(context, SavePairing)({}));
        expect(kept.added).toHaveLength(1);
        expect(yield* pico.devices).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect("says why a link that pico refuses cannot pair, and gives the app nothing", () =>
    Effect.gen(function* () {
      const relay = yield* localRelay;
      const pico = yield* picoBehind(relay.url);
      const { shell, kept } = yield* appShell;
      const { context, run } = yield* served(shell);
      const used = yield* pico.offer;
      yield* run(Context.get(context, Pair)({ offer: used, deviceName: "first" }));
      expect(
        yield* Effect.flip(run(Context.get(context, Pair)({ offer: used, deviceName: "second" }))),
      ).toStrictEqual({ _tag: "NotPaired", failure: "refused" });
      expect(kept.added).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "asks for the form with the link the app was opened with, and with the camera when asked to",
    () =>
      Effect.gen(function* () {
        const { shell, open } = yield* appShell;
        const { context, asked, run } = yield* served(shell);
        yield* open("usepico://pair?offer=abc");
        yield* Effect.yieldNow.pipe(Effect.repeat({ times: 50 }));
        expect(yield* SubscriptionRef.get(asked)).toStrictEqual({
          nth: 1,
          link: "usepico://pair?offer=abc",
          scan: false,
        });
        yield* run(Context.get(context, AskPairing)({ scan: true }));
        expect(yield* SubscriptionRef.get(asked)).toStrictEqual({ nth: 2, link: null, scan: true });
        expect(yield* run(Context.get(context, ScanCode)({}))).toBe("usepico://pair?offer=scanned");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "tells the screen why the app could not remove a host, which is a change that did not happen",
    () =>
      Effect.gen(function* () {
        const { shell, kept } = yield* appShell;
        const { context, run } = yield* served(shell);
        kept.unremovable = "the keychain is locked";
        expect(yield* Effect.flip(run(Context.get(context, RemoveHost)({ hostId: "a" })))).toBe(
          "the keychain is locked",
        );
        kept.unremovable = undefined;
        yield* run(Context.get(context, RemoveHost)({ hostId: "a" }));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "delivers the host icons again after a delivery failed, and once they arrived not again",
    () =>
      Effect.gen(function* () {
        const { shell, kept, change } = yield* appShell;
        kept.undeliverable = true;
        yield* served(shell);
        yield* Effect.yieldNow.pipe(Effect.repeat({ times: 50 }));
        expect(kept.delivered).toStrictEqual([]);
        kept.undeliverable = false;
        yield* change;
        yield* Effect.yieldNow.pipe(Effect.repeat({ times: 50 }));
        expect(kept.delivered).toStrictEqual([["a"]]);
        yield* change;
        yield* Effect.yieldNow.pipe(Effect.repeat({ times: 50 }));
        expect(kept.delivered).toStrictEqual([["a"]]);
      }).pipe(Effect.scoped),
  );
  it.effect("reads the list again when it changes during the first read", () =>
    Effect.gen(function* () {
      const { shell, kept, change } = yield* appShell;
      const reading = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const row = (hostId: string) => ({
        hostId,
        name: hostId,
        hostName: hostId,
        paired: true,
        relays: [],
      });
      let hosts = [row("a")];
      let reads = 0;
      const slow: AppShell = {
        ...shell,
        state: Effect.gen(function* () {
          const taken = hosts;
          if (reads++ === 0) {
            yield* Deferred.succeed(reading, undefined);
            yield* Deferred.await(release);
          }
          return {
            _tag: "Ready",
            current: null,
            hosts: taken,
            pending: null,
            bar: "none",
            sheet: false,
            form: false,
          } as const;
        }),
      };
      yield* served(slow);
      yield* Deferred.await(reading);
      hosts = [row("a"), row("b")];
      yield* change;
      yield* Deferred.succeed(release, undefined);
      yield* Effect.yieldNow.pipe(Effect.repeat({ times: 50 }));
      expect(kept.delivered.at(-1)).toStrictEqual(["a", "b"]);
    }).pipe(Effect.scoped),
  );
});
