import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Query from "effect/ui/Query";
import { Theme } from "@usepico/ui/client";
import { ConnectedPico } from "@usepico/ui-page/front-end";
import { registerColors, writeTokens } from "@usepico/ui-page/theme";
import { connectionOf } from "../page/service/front-end.ts";
import { elementById, failedToStart, updateOf } from "../page/phone.ts";
import { type Handover } from "../page/service/updater.ts";
import { neverAsked, Pairing } from "../page/service/pairing.ts";
import { type Shell, WhichPico } from "../page/service/which-pico.ts";
import { PairPage } from "../page/view/pair.ts";
import { Getting } from "../page/view/getting.ts";

// The app's own page has no stack or message field to protect, so a page it fetched goes in at once.
const atOnce: Handover = {
  mayGo: Effect.succeed(true),
  moment: Effect.void,
  change: Effect.never,
  kept: Effect.succeed(true),
};

// What the app comes with: pairing, and fetching and storing the page of the pico it is paired with. It shows
// the pairing page while the phone is not paired, and on a request from a page it replaced, whose Close
// goes back to that page.
export const launchInstalled = (shell: Shell) => {
  const pages = elementById("pages");
  registerColors();
  writeTokens(document.documentElement, Theme.defaults);
  Layer.launch(
    Layer.unwrap(
      Effect.gen(function* () {
        const pico = yield* Effect.flatMap(WhichPico, ({ now }) => now);
        const asked = yield* neverAsked;
        const deviceName = yield* shell.deviceName;
        const status = yield* Effect.orElseSucceed(shell.pages.status, () => ({
          shown: null,
          ready: null,
          refused: null,
          detour: false,
        }));
        const alone = pico._tag === "None" || pico._tag === "Unreadable";
        const pair = BrowserHost.mount(
          PairPage,
          { alone, deviceName, detour: status.detour },
          elementById("pair"),
        ).pipe(Layer.provide(Query.layer()));
        if (alone) return pair.pipe(Layer.provide(Pairing(shell, asked)));
        const { status: updating, run } = yield* updateOf({
          pages: shell.pages,
          handover: atOnce,
          report: true,
          started: Effect.void,
        });
        const shownStatus = BrowserHost.mount(Getting, {}, elementById("getting")).pipe(
          Layer.provideMerge(updating),
        );
        const connected = run.pipe(
          Layer.provideMerge(shownStatus),
          Layer.provide(
            Layer.unwrap(
              Effect.map(connectionOf(pico, shell), ({ source }) => ConnectedPico(source)),
            ),
          ),
        );
        return Layer.merge(pair, connected).pipe(Layer.provide(Pairing(shell, asked)));
      }),
    ).pipe(Layer.provide(WhichPico.layer(shell))),
  ).pipe(Effect.catchCause(failedToStart(shell.pages, pages)), Effect.runFork);
};
