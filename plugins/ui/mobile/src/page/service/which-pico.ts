import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { PairingOffer } from "@usepico/relay/api";
import { ServerId } from "@usepico/relay-channel";
import { pairThrough } from "@usepico/ui-page/front-end";
import type { Launch } from "@usepico/ui-page/launch";
import type { PairProblem } from "../api.ts";
import { launchFrom, type ReadHomeFile } from "./home-file.ts";
import type { Pages } from "./pages.ts";

// What ios/App/App/ShellPlugin.swift does for the page. A failure is a text a person can read.
export interface Shell {
  readonly readHomeFile: ReadHomeFile;
  // The text writePairing saved in the keychain last, or undefined when it never did.
  readonly readPairing: Effect.Effect<string | undefined, string>;
  readonly writePairing: (text: string) => Effect.Effect<void, string>;
  readonly deviceName: Effect.Effect<string>;
  // The text of a QR code before the camera, or undefined when the user cancels.
  readonly scan: Effect.Effect<string | undefined, string>;
  // Each usepico:// link the app was opened with, also the one that started it.
  readonly links: Stream.Stream<string>;
  // Ends each time the app is about to replace this page with its own, for a pairing link that opened the app:
  // the page writes what it keeps, and then asks for the app's own page.
  readonly leaving: Stream.Stream<void>;
  // Starts the page again from nothing.
  readonly reload: Effect.Effect<void>;
  readonly pages: Pages;
}

const Paired = Schema.TaggedStruct("Paired", {
  relay: Schema.String,
  serverId: ServerId,
  serverKey: Schema.Uint8ArrayFromBase64Url,
  deviceId: Schema.String,
  token: Schema.String,
});
type Paired = typeof Paired.Type;

// After pico has unpaired the phone, only which pico it was.
const Unpaired = Schema.TaggedStruct("Unpaired", { serverId: ServerId });

const Saved = Schema.fromJsonString(Schema.Union([Paired, Unpaired]));

export type Pico =
  | { readonly _tag: "HomeFile"; readonly launch: Launch }
  | Paired
  | typeof Unpaired.Type
  | { readonly _tag: "None" }
  | { readonly _tag: "Unreadable"; readonly problem: string };

const saved = (shell: Shell): Effect.Effect<Pico> =>
  shell.readPairing.pipe(
    Effect.flatMap((text) =>
      text === undefined
        ? Effect.succeed<Pico>({ _tag: "None" })
        : Schema.decodeEffect(Saved)(text).pipe(
            // The schema's own message quotes the text, and with it the token.
            Effect.mapError(() => "it is damaged"),
          ),
    ),
    Effect.catch((problem) => Effect.succeed<Pico>({ _tag: "Unreadable", problem })),
  );

// Which pico the page is for. It changes only when that pico unpairs the phone: a new pairing starts the
// page again, so nothing of one pico is left when another shows.
export class WhichPico extends Context.Service<
  WhichPico,
  {
    readonly now: Effect.Effect<Pico>;
    readonly changes: Stream.Stream<Pico>;
    readonly pair: (offer: PairingOffer, deviceName: string) => Effect.Effect<void, PairProblem>;
    // Saves the pairing that pair could not.
    readonly save: Effect.Effect<void, PairProblem>;
    readonly unpaired: Effect.Effect<void>;
  }
>()("pico/ui-mobile/WhichPico") {
  static readonly layer = (shell: Shell) =>
    Layer.effect(
      WhichPico,
      Effect.gen(function* () {
        const launch = yield* launchFrom(shell.readHomeFile);
        const pico = yield* SubscriptionRef.make<Pico>(
          launch === undefined ? yield* saved(shell) : { _tag: "HomeFile", launch },
        );
        const writing = yield* Semaphore.make(1);
        const write = (value: typeof Saved.Type) =>
          Effect.flatMap(Effect.orDie(Schema.encodeEffect(Saved)(value)), shell.writePairing);
        let replaced = false;
        const keep = (paired: Paired) =>
          Effect.gen(function* () {
            yield* write(paired);
            replaced = true;
          }).pipe(
            Effect.mapError((problem): PairProblem => ({ _tag: "NotSaved", problem })),
            (saving) => writing.withPermit(saving),
            Effect.andThen(shell.reload),
            Effect.andThen(Effect.never),
          );
        let latest: Effect.Effect<void, PairProblem> = Effect.void;
        return WhichPico.of({
          now: SubscriptionRef.get(pico),
          changes: SubscriptionRef.changes(pico),
          pair: ({ secret, ...route }, deviceName) =>
            pairThrough(route, { secret, deviceName }).pipe(
              Effect.mapError((failure): PairProblem => ({ _tag: "NotPaired", failure })),
              Effect.flatMap((credential) => {
                latest = keep({ _tag: "Paired", ...route, ...credential });
                return latest;
              }),
            ),
          save: Effect.suspend(() => latest),
          unpaired: Effect.gen(function* () {
            const now = yield* SubscriptionRef.get(pico);
            if (now._tag !== "Paired") return;
            const next = { _tag: "Unpaired", serverId: now.serverId } as const;
            yield* SubscriptionRef.set(pico, next);
            // A newer pairing is in the keychain already.
            if (replaced) return;
            yield* write(next).pipe(
              Effect.catch((problem) =>
                Effect.logWarning(`the unpaired pico could not be saved: ${problem}`),
              ),
            );
          }).pipe((saving) => writing.withPermit(saving)),
        });
      }),
    );
}
