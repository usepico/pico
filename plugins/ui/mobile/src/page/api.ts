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

// Opens the app's own page from the page of a host, where the hosts are.
export class OpenHosts extends Command.Service<OpenHosts>()("pico/ui-mobile/OpenHosts", {}) {}

// Switches to a host from the bar or the sheet. A change that the app cannot make is told to the user by the app.
export class SwitchHost extends Command.Service<SwitchHost>()("pico/ui-mobile/SwitchHost", {
  args: { hostId: Schema.String },
}) {}

// Switches to a host and opens the session of it that waits for an answer. The app opens it on the host's page when that page is
// ready, and only for a page that asked to hear it; a page from before shows the host.
export class OpenSession extends Command.Service<OpenSession>()("pico/ui-mobile/OpenSession", {
  args: { hostId: Schema.String, session: Schema.String },
}) {}

// Opens or closes the sheet of hosts, which takes every touch of the screen while it is open.
export class SetSheet extends Command.Service<SetSheet>()("pico/ui-mobile/SetSheet", {
  args: { open: Schema.Boolean },
  error: Schema.String,
}) {}

// Opens the Hosts screen over the bar and the sheet, or with form only the form that adds a host, which closes to the bar.
export class OpenHostsScreen extends Command.Service<OpenHostsScreen>()(
  "pico/ui-mobile/OpenHostsScreen",
  { args: { form: Schema.Boolean }, error: Schema.String },
) {}

// The form that adds a host has closed: the app goes back to the bar when the form was opened over it.
export class CloseForm extends Command.Service<CloseForm>()("pico/ui-mobile/CloseForm", {
  error: Schema.String,
}) {}

// A host as the Hosts screen lists it. The phone's token and keys for it stay in the app.
export const HostRow = Schema.Struct({
  hostId: Schema.String,
  // What the phone calls the host.
  name: Schema.String,
  // What the host calls itself.
  hostName: Schema.String,
  // False after pico unpaired the phone.
  paired: Schema.Boolean,
  relays: Schema.Array(Schema.String),
});
export type HostRow = typeof HostRow.Type;

export const HostsView = Schema.Union([
  Schema.TaggedStruct("Ready", {
    current: Schema.NullOr(Schema.String),
    hosts: Schema.Array(HostRow),
    // The host that was removed and can come back until the notice ends, which the app decides.
    pending: Schema.NullOr(Schema.Struct({ name: Schema.String })),
    // "none" while the app's own page is a screen. Otherwise it lies over a host's page, and the bar is "shown" over the page at
    // the bottom of its stack or while the page has not said where it is yet, and "away" below the screen over any other page
    // and while a keyboard is up.
    bar: Schema.Literals(["none", "away", "shown"]),
    // True while the sheet of hosts is open over the bar. The app decides, since VoiceOver's escape gesture closes it too.
    sheet: Schema.Boolean,
    // True while the form that adds a host is open over the bar or the sheet. The page draws no screen under it, so that the
    // Hosts screen does not show while the form opens or closes.
    form: Schema.Boolean,
  }),
  // The list is in the keychain and could not be read, or is damaged. Nothing was changed.
  Schema.TaggedStruct("Unreadable", { problem: Schema.String }),
  // bun run mobile started the app on a home, which stays.
  Schema.TaggedStruct("Home", {}),
]);
export type HostsView = typeof HostsView.Type;

export class HostsState extends Query.StreamService<HostsState>()("pico/ui-mobile/HostsState", {
  success: HostsView,
}) {}

// Counts the times the pairing form was asked for, with the link the latest one brought and whether it starts with the
// camera.
export const PairingAsk = Schema.Struct({
  nth: Schema.Int,
  link: Schema.NullOr(Schema.String),
  scan: Schema.Boolean,
});
export type PairingAsk = typeof PairingAsk.Type;

export class PairingAsked extends Query.StreamService<PairingAsked>()(
  "pico/ui-mobile/PairingAsked",
  { success: PairingAsk },
) {}

export class AskPairing extends Command.Service<AskPairing>()("pico/ui-mobile/AskPairing", {
  args: { scan: Schema.Boolean },
}) {}

export const PairProblem = Schema.Union([
  Schema.TaggedStruct("NotPaired", {
    failure: Schema.Literals(["unreachable", "noAnswer", "dropped", "expired", "refused"]),
  }),
  // pico has paired the phone, but the app did not keep the host. SavePairing tries again.
  Schema.TaggedStruct("NotSaved", { problem: Schema.String }),
]);
export type PairProblem = typeof PairProblem.Type;

export const offerIn = (link: string) => Schema.decodeOption(OfferLink)(link.trim());

// Adds the host, or gives a host that is there its new pairing, and shows it.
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

// A failure is a text a person can read, and means that nothing changed.
export class ShowHost extends Command.Service<ShowHost>()("pico/ui-mobile/ShowHost", {
  args: { hostId: Schema.String },
  error: Schema.String,
}) {}

export const RenameProblem = Schema.Union([
  Schema.TaggedStruct("Taken", { name: Schema.String }),
  Schema.TaggedStruct("Failed", { problem: Schema.String }),
]);
export type RenameProblem = typeof RenameProblem.Type;

// An empty name brings back the host's own name.
export class RenameHost extends Command.Service<RenameHost>()("pico/ui-mobile/RenameHost", {
  args: { hostId: Schema.String, name: Schema.String },
  error: RenameProblem,
}) {}

export class RemoveHost extends Command.Service<RemoveHost>()("pico/ui-mobile/RemoveHost", {
  args: { hostId: Schema.String },
  error: Schema.String,
}) {}

export class RestoreHost extends Command.Service<RestoreHost>()("pico/ui-mobile/RestoreHost", {
  error: Schema.String,
}) {}

// Goes back to the host that shows, when there is one.
export class CloseHosts extends Command.Service<CloseHosts>()("pico/ui-mobile/CloseHosts", {
  error: Schema.String,
}) {}

export class ReadAgain extends Command.Service<ReadAgain>()("pico/ui-mobile/ReadAgain", {
  error: Schema.String,
}) {}

// Replaces a list that could not be read by an empty one.
export class StartOver extends Command.Service<StartOver>()("pico/ui-mobile/StartOver", {
  error: Schema.String,
}) {}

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
