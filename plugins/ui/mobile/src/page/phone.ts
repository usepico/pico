import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import type { PageContent } from "@usepico/page-build/page";
import { Theme } from "@usepico/ui/client";
import {
  type DeviceStore,
  DraftStore,
  type ImportEntry,
  type OpenRequest,
  shownTabs,
} from "@usepico/ui-page/front-end";
import { registerColors, showTheme, writeTokens } from "@usepico/ui-page/theme";
import { AskPairing, UpdateStatus, WhichPicoStatus } from "./api.ts";
import { FrontEnd, type ShownPico } from "./service/front-end.ts";
import { browserHandover } from "./service/handover.ts";
import type { Pages } from "./service/pages.ts";
import { statusOf } from "./service/pairing.ts";
import { StackStore } from "./service/stack-store.ts";
import { follow, type Handover, type Progress } from "./service/updater.ts";
import { type Shell, WhichPico } from "./service/which-pico.ts";
import { showStack } from "./stack/pages.ts";
import { Status } from "./view/status.ts";

export const elementById = (id: string) => {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`index.html has no #${id} element`);
  return element;
};

// How long the page waits for what it keeps on the device before the app replaces it.
const writeLimit = "3 seconds";

// What the status strip says of the fetch of pico's page, and the part that fetches on each connection. The page
// the app came with reports its progress and failures, since it has nothing else to show; a page pico built says
// nothing of a fetch that goes well. started runs once the fetching part runs.
export const updateOf = ({
  pages,
  handover,
  report,
  started,
}: {
  readonly pages: Pages;
  readonly handover: Handover;
  readonly report: boolean;
  readonly started: Effect.Effect<void>;
}) =>
  Effect.gen(function* () {
    const status = yield* Effect.orElseSucceed(pages.status, () => ({
      shown: null,
      refused: null,
      detour: false,
    }));
    const state = yield* SubscriptionRef.make({
      progress: { _tag: "Idle" } as Progress,
      refused: status.refused,
      installed: status.shown === null,
    });
    const progress = (next: Progress) =>
      report
        ? SubscriptionRef.update(state, (now) => ({ ...now, progress: next }))
        : next._tag === "Failed"
          ? Effect.logWarning(`pico's page could not be fetched: ${next.reason}`)
          : Effect.void;
    return {
      status: UpdateStatus.toLayer(() => SubscriptionRef.changes(state)),
      run: Layer.effectDiscard(
        Effect.andThen(Effect.forkScoped(follow({ pages, handover, progress })), started),
      ),
    };
  });

// The line a page that cannot start leaves for the app to show, one line and no longer than a status strip
// can hold.
const reasonOf = (cause: Cause.Cause<unknown>) =>
  `pico could not start: ${Cause.pretty(cause).split("\n")[0]?.slice(0, 200) ?? ""}`;

export const failedToStart = (pages: Pages, root: HTMLElement) => (cause: Cause.Cause<unknown>) =>
  Effect.gen(function* () {
    const reason = reasonOf(cause);
    root.textContent = reason;
    yield* pages.failed(reason);
  });

interface Phone {
  readonly shell: Shell;
  readonly content: PageContent;
  readonly importEntry: ImportEntry;
  readonly store: DeviceStore;
}

// What the views read of the pairing. The page pico built never pairs: it asks the app for its own page.
const PicoStatus = (pages: Pages) =>
  Layer.mergeAll(
    WhichPicoStatus.toLayer(
      Effect.map(
        WhichPico,
        ({ changes }) =>
          () =>
            Stream.map(changes, statusOf),
      ),
    ),
    AskPairing.toLayer(() => Effect.ignore(pages.showInstalled)),
  );

// The stack of pages under the bar, the connection's status, and the theme and stylesheets of the plugins,
// then the part that takes pico's later pages.
const front = (
  { shell, content, importEntry, store }: Phone,
  pico: ShownPico,
  written: ReturnType<typeof writeTokens>,
) =>
  Layer.unwrap(
    Effect.map(Effect.all([Queue.unbounded<OpenRequest>(), shownTabs]), ([requests, tabs]) => {
      const mounts = Layer.mergeAll(
        BrowserHost.mount(Status, {}, elementById("status")),
        Layer.effectDiscard(
          showStack(
            {
              bar: elementById("bar"),
              pages: elementById("pages"),
              pair: () => Effect.runFork(Effect.ignore(shell.pages.showInstalled)),
            },
            requests,
            tabs,
          ),
        ),
        Layer.effectDiscard(showTheme(document.documentElement, written)),
      );
      return Layer.unwrap(
        Effect.gen(function* () {
          const drafts = yield* DraftStore;
          const stack = yield* StackStore;
          const kept = Effect.ignore(
            Effect.timeout(Effect.andThen(drafts.written, stack.written), writeLimit),
          );
          const { status, run } = yield* updateOf({
            pages: shell.pages,
            handover: browserHandover(kept),
            report: false,
            started: Effect.ignore(shell.pages.started),
          });
          return run.pipe(Layer.provideMerge(mounts.pipe(Layer.provideMerge(status))));
        }),
      ).pipe(
        Layer.provide(FrontEnd({ pico, shell, store, content, importEntry, requests, tabs })),
        Layer.provide(PicoStatus(shell.pages)),
      );
    }),
  );

// Shows pico/ui's default theme at once, then the pico this phone is for, the way the page pico built for it
// shows it. A phone with no pico to show has no use for this page, and asks the app for its own.
export const launchPhone = (phone: Phone) => {
  const pages = elementById("pages");
  registerColors();
  const written = writeTokens(document.documentElement, Theme.defaults);
  Layer.launch(
    Layer.unwrap(
      Effect.gen(function* () {
        const pico = yield* Effect.flatMap(WhichPico, ({ now }) => now);
        if (pico._tag === "None" || pico._tag === "Unreadable") {
          yield* Effect.ignore(phone.shell.pages.showInstalled);
          return Layer.empty;
        }
        return front(phone, pico, written);
      }),
    ).pipe(Layer.provide(WhichPico.layer(phone.shell))),
  ).pipe(Effect.catchCause(failedToStart(phone.shell.pages, pages)), Effect.runFork);
};
