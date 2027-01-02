import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Route } from "@usepico/devices/api";
import { HostId } from "@usepico/ui-page/front-end";
import type { Launch } from "@usepico/ui-page/launch";
import { launchFrom, type ReadHomeFile } from "./home-file.ts";
import type { Pages } from "./pages.ts";

// What ios/App/App/ShellPlugin.swift does for the page of one host. A failure is a text a person can read.
export interface Shell {
  readonly readHomeFile: ReadHomeFile;
  // This host's pairing as text, or undefined when the phone has none for it. A page gets no other host's.
  readonly readPairing: Effect.Effect<string | undefined, string>;
  // Says that pico no longer accepts the pairing this page started with. The app takes nothing else from a page.
  readonly writePairing: (text: string) => Effect.Effect<void, string>;
  // Ends each time the app is about to put this page out of sight: the page writes what it keeps, and then asks for
  // the app's own page, which tells the app that it did.
  readonly leaving: Stream.Stream<void>;
  // This host as the user named it on this phone, when the page starts listening and after each rename. Never another host.
  // othersNeedYou is how many sessions wait on the user's other hosts, a number and nothing more; an app from before sends none.
  readonly host: Stream.Stream<{
    readonly name: string;
    readonly hostId: string;
    readonly othersNeedYou?: number;
  }>;
  // Each session of this host that the user asked to open from the app's bar. Listening says that this page can open one, and
  // comes after its stack is there and before it says where it is.
  readonly openSession: Stream.Stream<string>;
  readonly pages: Pages;
}

export const Paired = Schema.TaggedStruct("Paired", {
  hostId: HostId,
  hostKey: Schema.Uint8ArrayFromBase64Url,
  hostName: Schema.String,
  routes: Schema.NonEmptyArray(Route),
  deviceId: Schema.String,
  token: Schema.String,
});
type Paired = typeof Paired.Type;

// After pico has unpaired the phone, only which pico it was.
const Unpaired = Schema.TaggedStruct("Unpaired", { hostId: HostId });

export const Saved = Schema.fromJsonString(Schema.Union([Paired, Unpaired]));

export type Pico =
  | { readonly _tag: "HomeFile"; readonly launch: Launch }
  | Paired
  | typeof Unpaired.Type
  | { readonly _tag: "None" }
  | { readonly _tag: "Unreadable"; readonly problem: string };

// The views get no credential.
export const statusOf = (pico: Pico) =>
  pico._tag === "Unreadable" ? pico : ({ _tag: pico._tag } as const);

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

// Which pico the page is for. It is one host's, and changes only when that pico unpairs the phone.
export class WhichPico extends Context.Service<
  WhichPico,
  {
    readonly now: Effect.Effect<Pico>;
    readonly changes: Stream.Stream<Pico>;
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
        return WhichPico.of({
          now: SubscriptionRef.get(pico),
          changes: SubscriptionRef.changes(pico),
          unpaired: Effect.gen(function* () {
            const now = yield* SubscriptionRef.get(pico);
            if (now._tag !== "Paired") return;
            const next = { _tag: "Unpaired", hostId: now.hostId } as const;
            yield* SubscriptionRef.set(pico, next);
            yield* Effect.orDie(Schema.encodeEffect(Saved)(next)).pipe(
              Effect.flatMap(shell.writePairing),
              Effect.catch((problem) =>
                Effect.logWarning(`the unpaired pico could not be saved: ${problem}`),
              ),
            );
          }),
        });
      }),
    );
}
