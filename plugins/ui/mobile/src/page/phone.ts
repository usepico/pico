import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import type { PageContent } from "@usepico/page-build/page";
import { Icons, Theme } from "@usepico/ui/client";
import {
  DraftsLive,
  type DeviceStore,
  DraftStore,
  type ImportEntry,
  type OpenRequest,
  PlaceStore,
  shownTabs,
} from "@usepico/ui-page/front-end";
import { writeIcons } from "@usepico/ui-page/icons";
import { showIcons } from "@usepico/ui-page/show-icons";
import { registerColors, rememberedTokens, showTheme, writeTokens } from "@usepico/ui-page/theme";
import { OpenHosts, type UpdateState, UpdateStatus, WhichPicoStatus } from "./api.ts";
import { Connection } from "@usepico/ui-page/front-end";
import { connectionOf, FrontEnd, type ShownPico } from "./service/front-end.ts";
import { exists } from "./service/existing.ts";
import { browserHandover } from "./service/handover.ts";
import type { Pages } from "./service/pages.ts";
import { StackStore } from "./service/stack-store.ts";
import { follow, type Handover, type Progress, swap } from "./service/updater.ts";
import { type Shell, statusOf, WhichPico } from "./service/which-pico.ts";
import { showStack } from "./stack/pages.ts";
import { Status } from "./view/status.ts";

export const elementById = (id: string) => {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`index.html has no #${id} element`);
  return element;
};

// How long the page waits for what it keeps on the device before the app replaces it. A swap has no hurry: when
// the writes took longer, it waits for the next moment.
const writeLimit = "3 seconds";

// What the status strip says of the fetch of pico's page, the part that fetches on each connection and the part
// that uses a page that is ready. The page the app came with reports its progress, since it has nothing else
// to show; a page pico built says nothing of a fetch that goes well. started runs once the fetching part runs.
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
      ready: null,
      refused: null,
    }));
    const state = yield* SubscriptionRef.make({
      progress: { _tag: "Idle" } as Progress,
      bar: null as UpdateState["bar"],
      refused: status.refused,
      installed: status.shown === null,
    });
    const ready = yield* SubscriptionRef.make<string | null>(status.ready);
    // A page that is shown says nothing of a fetch that goes well, only of one that fails.
    const progress = (next: Progress) =>
      Effect.gen(function* () {
        // pico has the shown page again, or another one: what the app refused of it may be over.
        const refused =
          next._tag === "Idle"
            ? (yield* Effect.orElseSucceed(pages.status, () => status)).refused
            : undefined;
        if (report || next._tag !== "Fetching")
          yield* SubscriptionRef.update(state, (now) => ({
            ...now,
            progress: next,
            refused: refused === undefined ? now.refused : refused,
            bar:
              next._tag === "Fetching"
                ? { done: next.done, total: next.total }
                : next._tag === "Idle"
                  ? null
                  : now.bar,
          }));
      });
    return {
      changes: SubscriptionRef.changes(state),
      status: UpdateStatus.toLayer(() => SubscriptionRef.changes(state)),
      // The page says that it started only once the part that takes later pages and the part that uses them run:
      // a defect in either before that fails the page, which the app refuses. After it the page is refused all the
      // same, so that the app shows the page before it or its own, which has an updater.
      run: Layer.effectDiscard(
        Effect.gen(function* () {
          const linked = yield* Deferred.make<void>();
          const listening = yield* Deferred.make<void>();
          const dead = yield* Deferred.make<void, unknown>();
          let begun = false;
          const watched = <R>(part: Effect.Effect<unknown, unknown, R>) =>
            part.pipe(
              Effect.catchCause((cause) =>
                begun
                  ? Effect.ignore(pages.failed(reasonOf(cause)))
                  : Deferred.failCause(dead, cause),
              ),
            );
          yield* Effect.forkScoped(
            watched(
              follow({
                pages,
                progress,
                ready: (id) => SubscriptionRef.set(ready, id),
                linked: Deferred.succeed(linked, undefined),
              }),
            ),
          );
          yield* Effect.forkScoped(
            watched(
              swap({
                pages,
                handover,
                ready: SubscriptionRef.changes(ready),
                listening: Deferred.succeed(listening, undefined),
              }),
            ),
          );
          yield* Effect.raceFirst(
            Effect.all([Deferred.await(linked), Deferred.await(listening)]),
            Deferred.await(dead),
          );
          begun = true;
          yield* started;
        }),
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
export const PicoStatus = Layer.effect(
  WhichPicoStatus,
  Effect.map(
    WhichPico,
    ({ changes }) =>
      () =>
        Stream.map(changes, statusOf),
  ),
);

const lastKey = "pico/ui/theme-last";

// The key of the pico this phone showed last. Its colors are written before the native bridge has said which
// pico is shown now, so a phone that starts on a remembered theme does not show the defaults first.
const lastShown = () => {
  try {
    return localStorage.getItem(lastKey);
  } catch {
    return null;
  }
};

const keepShown = (keyPrefix: string) => {
  try {
    localStorage.setItem(lastKey, keyPrefix);
  } catch {
    // A blocked store costs only the next start its first colors.
  }
};

// The stack of pages under the bar, the connection's status, and the theme and stylesheets of the plugins,
// then the part that takes pico's later pages.
const front = (phone: Phone, pico: ShownPico, first: ReadonlySet<string>) => {
  const { shell, content, importEntry, store } = phone;
  return Layer.unwrap(
    Effect.map(Effect.all([Queue.unbounded<OpenRequest>(), shownTabs]), ([requests, tabs]) =>
      Layer.unwrap(
        Effect.gen(function* () {
          const { keyPrefix } = yield* connectionOf(pico, shell);
          const connection = yield* Connection;
          const written = writeTokens(document.documentElement, rememberedTokens(keyPrefix), first);
          keepShown(keyPrefix);
          const drafts = yield* DraftStore;
          const stack = yield* StackStore;
          const places = yield* PlaceStore;
          const kept = Effect.all([drafts.written, stack.written, places.written], {
            discard: true,
          }).pipe(
            Effect.timeout(writeLimit),
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          );
          // The app's own page has the hosts, so the pages leave for it once what they keep is written. The app asks
          // the same when it is about to put this page out of sight, and takes the answer for it.
          const leave = (pressed: boolean) =>
            Effect.andThen(kept, Effect.ignore(shell.pages.showInstalled(pressed)));
          const runFork = Effect.runForkWith(yield* Effect.context<never>());
          const { status, run } = yield* updateOf({
            pages: shell.pages,
            handover: browserHandover(kept),
            report: false,
            started: Effect.ignore(shell.pages.started),
          });
          const mounts = Layer.mergeAll(
            BrowserHost.mount(Status, {}, elementById("status")),
            Layer.effectDiscard(
              Effect.provide(
                showStack(
                  {
                    bar: elementById("bar"),
                    pages: elementById("pages"),
                    hosts: () => runFork(leave(true)),
                    atRoot: shell.pages.atRoot,
                    host: shell.host,
                    openSession: shell.openSession,
                    hasSession: exists(connection),
                  },
                  requests,
                  tabs,
                ),
                DraftsLive,
              ),
            ),
            Layer.effectDiscard(showTheme(document.documentElement, written, keyPrefix)),
            Layer.effectDiscard(showIcons),
            Layer.effectDiscard(
              Effect.forkScoped(Stream.runForEach(shell.leaving, () => leave(false))),
            ),
          ).pipe(Layer.provide(OpenHosts.toLayer(() => leave(true))));
          return run.pipe(Layer.provideMerge(mounts.pipe(Layer.provideMerge(status))));
        }),
      ).pipe(
        Layer.provide(FrontEnd({ pico, shell, store, content, importEntry, requests, tabs })),
        Layer.provide(PicoStatus),
      ),
    ),
  );
};

// Shows the theme the pico shown last showed last, or pico/ui's default, and the default icons at once, then the pico this phone is for, the way the page pico built for it
// shows it. A host with no pairing to show has no use for this page, and asks the app for its own.
export const launchPhone = (phone: Phone) => {
  const pages = elementById("pages");
  registerColors();
  const last = lastShown();
  const first = writeTokens(
    document.documentElement,
    last === null ? Theme.defaults : rememberedTokens(last),
  );
  writeIcons(Icons.defaults);
  Layer.launch(
    Layer.unwrap(
      Effect.gen(function* () {
        const pico = yield* Effect.flatMap(WhichPico, ({ now }) => now);
        if (pico._tag === "None" || pico._tag === "Unreadable") {
          yield* Effect.ignore(phone.shell.pages.showInstalled(true));
          return Layer.empty;
        }
        return front(phone, pico, first);
      }),
    ).pipe(Layer.provide(WhichPico.layer(phone.shell))),
  ).pipe(Effect.catchCause(failedToStart(phone.shell.pages, pages)), Effect.runFork);
};
