import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { pairThrough } from "@usepico/ui-page/front-end";
import {
  AskPairing,
  CloseForm,
  CloseHosts,
  HostsState,
  type HostsView,
  Pair,
  type PairingAsk,
  PairingAsked,
  type PairProblem,
  ReadAgain,
  RemoveHost,
  RenameHost,
  type RenameProblem,
  RestoreHost,
  SavePairing,
  ScanCode,
  SetSheet,
  ShowHost,
  StartOver,
  SwitchHost,
  OpenHostsScreen,
  OpenSession,
} from "../../page/api.ts";
import { Saved } from "../../page/service/which-pico.ts";
import { CountsState } from "../api.ts";
import { Counts, type CountsShell, waitingOf } from "./counts.ts";

// What ios/App/App/HostsPlugin.swift does for the app's own page. A failure is a text a person can read.
export interface AppShell extends CountsShell {
  // Switches to the host and opens this session of it, as far as the host's page can.
  readonly openSession: (hostId: string, session: string) => Effect.Effect<void, string>;
  readonly state: Effect.Effect<HostsView, string>;
  // Ends each time the list changed, or the page came into view.
  readonly changes: Stream.Stream<void>;
  // Adds the host that a pairing is for, or gives a host that is there its new pairing, and shows it.
  readonly add: (pairing: string) => Effect.Effect<void, string>;
  readonly rename: (hostId: string, name: string) => Effect.Effect<void, RenameProblem>;
  readonly remove: (hostId: string) => Effect.Effect<void, string>;
  // Puts back the host that was removed last, while the app still has it.
  readonly restore: Effect.Effect<void, string>;
  readonly show: (hostId: string) => Effect.Effect<void, string>;
  // Switches from the bar or the sheet. The app tells the user when it cannot, so this fails with nothing to show.
  readonly switchTo: (hostId: string) => Effect.Effect<void, string>;
  readonly openScreen: (form: boolean) => Effect.Effect<void, string>;
  // Opens or closes the sheet of hosts, which takes every touch of the screen.
  readonly sheet: (open: boolean) => Effect.Effect<void, string>;
  // Gives the app each host's icon as a picture, for the page it puts up for a host that has no web view yet.
  readonly marks: (hostIds: ReadonlyArray<string>) => Effect.Effect<void, string>;
  readonly close: Effect.Effect<void, string>;
  readonly closeForm: Effect.Effect<void, string>;
  readonly readAgain: Effect.Effect<void, string>;
  readonly startOver: Effect.Effect<void, string>;
  // The text of a QR code before the camera, or undefined when the user cancels.
  readonly scan: Effect.Effect<string | undefined, string>;
  readonly deviceName: Effect.Effect<string>;
  // Each usepico:// link the app was opened with, also the one that started it.
  readonly links: Stream.Stream<string>;
}

export type Asked = SubscriptionRef.SubscriptionRef<PairingAsk>;

export const neverAsked: Effect.Effect<Asked> = SubscriptionRef.make<PairingAsk>({
  nth: 0,
  link: null,
  scan: false,
});

// Shows the pairing form, with the link in it when there is one.
const askPairing = (asked: Asked, link: string | null, scan: boolean) =>
  SubscriptionRef.update(asked, ({ nth }) => ({ nth: nth + 1, link, scan }));

export const Hosts = (shell: AppShell, asked: Asked) => {
  // What the latest pairing that pico accepted needs to be kept, for a press on Save again.
  let latest: Effect.Effect<void, PairProblem> = Effect.void;
  const keep = (paired: Schema.Schema.Type<typeof Saved>) =>
    Effect.orDie(Schema.encodeEffect(Saved)(paired)).pipe(
      Effect.flatMap(shell.add),
      Effect.mapError((problem): PairProblem => ({ _tag: "NotSaved", problem })),
    );
  // Merged, so that a change during the first read is heard and reads again.
  const states = Stream.merge(Stream.make(undefined), shell.changes).pipe(
    Stream.mapEffect(() =>
      shell.state.pipe(
        Effect.catch((problem) => Effect.succeed<HostsView>({ _tag: "Unreadable", problem })),
      ),
    ),
  );
  let marked = "";
  const counting = Layer.unwrap(
    Effect.map(Counts({ ...shell, changes: shell.changes }), (counts) =>
      Layer.mergeAll(
        CountsState.toLayer(() => counts.views),
        Layer.effectDiscard(
          Effect.forkScoped(
            counts.views.pipe(
              Stream.map((view) =>
                Object.fromEntries(
                  Object.entries(view.lines).map(([hostId, line]) => [hostId, waitingOf(line)]),
                ),
              ),
              Stream.changes,
              Stream.runForEach((waiting) => Effect.ignore(shell.tell(waiting))),
            ),
          ),
        ),
      ),
    ),
  );
  return Layer.mergeAll(
    counting,
    OpenSession.toLayer(({ hostId, session }) => Effect.ignore(shell.openSession(hostId, session))),
    HostsState.toLayer(() => states),
    Layer.effectDiscard(
      Effect.forkScoped(
        Stream.runForEach(states, (view) => {
          if (view._tag !== "Ready") return Effect.void;
          const ids = view.hosts.map(({ hostId }) => hostId);
          const key = ids.join(",");
          if (key === marked) return Effect.void;
          return shell.marks(ids).pipe(
            Effect.tap(() => Effect.sync(() => void (marked = key))),
            Effect.ignore,
          );
        }),
      ),
    ),
    PairingAsked.toLayer(() => SubscriptionRef.changes(asked)),
    AskPairing.toLayer(({ scan }) => askPairing(asked, null, scan)),
    Pair.toLayer(({ offer: { secret, ...route }, deviceName }) =>
      pairThrough(route, { secret, deviceName }).pipe(
        Effect.mapError((failure): PairProblem => ({ _tag: "NotPaired", failure })),
        Effect.flatMap((credential) => {
          latest = keep({ _tag: "Paired", ...route, ...credential });
          return latest;
        }),
      ),
    ),
    SavePairing.toLayer(() => Effect.suspend(() => latest)),
    ScanCode.toLayer(() => Effect.map(shell.scan, (text) => text ?? null)),
    ShowHost.toLayer(({ hostId }) => shell.show(hostId)),
    SwitchHost.toLayer(({ hostId }) => Effect.ignore(shell.switchTo(hostId))),
    SetSheet.toLayer(({ open }) => shell.sheet(open)),
    OpenHostsScreen.toLayer(({ form }) => shell.openScreen(form)),
    RenameHost.toLayer(({ hostId, name }) => shell.rename(hostId, name)),
    RemoveHost.toLayer(({ hostId }) => shell.remove(hostId)),
    RestoreHost.toLayer(() => shell.restore),
    CloseHosts.toLayer(() => shell.close),
    CloseForm.toLayer(() => shell.closeForm),
    ReadAgain.toLayer(() => shell.readAgain),
    StartOver.toLayer(() => shell.startOver),
    Layer.effectDiscard(
      Effect.forkScoped(Stream.runForEach(shell.links, (link) => askPairing(asked, link, false))),
    ),
  );
};
