import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";
import { OfferLink } from "@usepico/relay/api";

// The pico the app shows, or why it shows none.
const PicoState = Schema.Union([
  Schema.TaggedStruct("HomeFile", {}),
  Schema.TaggedStruct("Paired", {}),
  Schema.TaggedStruct("Unpaired", {}),
  Schema.TaggedStruct("None", {}),
  Schema.TaggedStruct("Unreadable", { problem: Schema.String }),
]);

export class WhichPicoStatus extends Query.StreamService<WhichPicoStatus>()(
  "pico/ui-mobile/WhichPicoStatus",
  { success: PicoState },
) {}

// Counts the times the pairing page was asked for, with the link the latest one brought.
export const PairingAsk = Schema.Struct({ nth: Schema.Int, link: Schema.NullOr(Schema.String) });
export type PairingAsk = typeof PairingAsk.Type;

export class PairingAsked extends Query.StreamService<PairingAsked>()(
  "pico/ui-mobile/PairingAsked",
  { success: PairingAsk },
) {}

export class AskPairing extends Command.Service<AskPairing>()("pico/ui-mobile/AskPairing", {}) {}

export const PairProblem = Schema.Union([
  Schema.TaggedStruct("NotPaired", {
    failure: Schema.Literals(["unreachable", "noAnswer", "dropped", "expired", "refused"]),
  }),
  // pico has paired the phone, but the keychain did not take it. SavePairing tries again.
  Schema.TaggedStruct("NotSaved", { problem: Schema.String }),
]);
export type PairProblem = typeof PairProblem.Type;

export const offerIn = (link: string) => Schema.decodeOption(OfferLink)(link.trim());

// Both end with the page starting again on the new pico.
export class Pair extends Command.Service<Pair>()("pico/ui-mobile/Pair", {
  args: { offer: Schema.toType(OfferLink), deviceName: Schema.String },
  error: PairProblem,
}) {}

export class SavePairing extends Command.Service<SavePairing>()("pico/ui-mobile/SavePairing", {
  error: PairProblem,
}) {}

export class ScanCode extends Command.Service<ScanCode>()("pico/ui-mobile/ScanCode", {
  success: Schema.NullOr(Schema.String),
  error: Schema.String,
}) {}

export class StartAgain extends Command.Service<StartAgain>()("pico/ui-mobile/StartAgain", {}) {}
