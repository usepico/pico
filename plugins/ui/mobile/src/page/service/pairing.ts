import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import {
  AskPairing,
  LeavePairing,
  Pair,
  type PairingAsk,
  PairingAsked,
  SavePairing,
  ScanCode,
  StartAgain,
  WhichPicoStatus,
} from "../api.ts";
import { type Pico, type Shell, WhichPico } from "./which-pico.ts";

export type Asked = SubscriptionRef.SubscriptionRef<PairingAsk>;

export const neverAsked: Effect.Effect<Asked> = SubscriptionRef.make<PairingAsk>({
  nth: 0,
  link: null,
});

// Shows the pairing page, with the link in its form when there is one.
const askPairing = (asked: Asked, link: string | null) =>
  SubscriptionRef.update(asked, ({ nth }) => ({ nth: nth + 1, link }));

// The views get no credential.
export const statusOf = (pico: Pico) =>
  pico._tag === "Unreadable" ? pico : ({ _tag: pico._tag } as const);

export const Pairing = (shell: Shell, asked: Asked) =>
  Layer.mergeAll(
    WhichPicoStatus.toLayer(
      Effect.map(
        WhichPico,
        ({ changes }) =>
          () =>
            Stream.map(changes, statusOf),
      ),
    ),
    PairingAsked.toLayer(() => SubscriptionRef.changes(asked)),
    AskPairing.toLayer(() => askPairing(asked, null)),
    Pair.toLayer(
      Effect.map(
        WhichPico,
        ({ pair }) =>
          ({ offer, deviceName }) =>
            pair(offer, deviceName),
      ),
    ),
    SavePairing.toLayer(
      Effect.map(
        WhichPico,
        ({ save }) =>
          () =>
            save,
      ),
    ),
    ScanCode.toLayer(() => Effect.map(shell.scan, (text) => text ?? null)),
    StartAgain.toLayer(() => shell.reload),
    LeavePairing.toLayer(() => Effect.ignore(shell.pages.showStored)),
    Layer.effectDiscard(
      Effect.forkScoped(Stream.runForEach(shell.links, (link) => askPairing(asked, link))),
    ),
  );
