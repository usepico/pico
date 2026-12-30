import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";
import { OfferLink } from "@usepico/devices/api";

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

// Goes back to the page the app showed before it opened its own for pairing.
export class LeavePairing extends Command.Service<LeavePairing>()(
  "pico/ui-mobile/LeavePairing",
  {},
) {}

export class StartAgain extends Command.Service<StartAgain>()("pico/ui-mobile/StartAgain", {}) {}

// What the page the app shows is doing about pico's page, for the strip under the bar.
export const UpdateState = Schema.Struct({
  progress: Schema.Union([
    Schema.TaggedStruct("Idle", {}),
    Schema.TaggedStruct("Fetching", { done: Schema.Int, total: Schema.Int }),
    Schema.TaggedStruct("Failed", { reason: Schema.String }),
  ]),
  // How far the latest fetch got, kept while it fails, and null before one began or once it ended.
  bar: Schema.NullOr(Schema.Struct({ done: Schema.Int, total: Schema.Int })),
  // The latest page that did not start, with why. installed is true when the app shows its own page, so there
  // is no page from before to fall back to.
  refused: Schema.NullOr(Schema.Struct({ id: Schema.String, reason: Schema.String })),
  installed: Schema.Boolean,
});
export type UpdateState = typeof UpdateState.Type;

export class UpdateStatus extends Query.StreamService<UpdateStatus>()(
  "pico/ui-mobile/UpdateStatus",
  { success: UpdateState },
) {}
