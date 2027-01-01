import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import { Theme } from "@usepico/ui/client";
import { ConnectedPico } from "@usepico/ui-page/front-end";
import { registerColors, writeTokens } from "@usepico/ui-page/theme";
import { connectionOf } from "../page/service/front-end.ts";
import { elementById, failedToStart, PicoStatus, updateOf } from "../page/phone.ts";
import { type Handover } from "../page/service/updater.ts";
import { type Shell, WhichPico } from "../page/service/which-pico.ts";
import { OpenHosts } from "../page/api.ts";
import { Getting } from "../page/view/getting.ts";

// The page the host's web view shows while it has no page of its own, so there is no stack or message field to protect,
// and a page it fetched goes in at once.
const atOnce: Handover = {
  mayGo: Effect.succeed(true),
  moment: Effect.void,
  change: Effect.never,
  kept: Effect.succeed(true),
};

// What the app comes with for one host: fetching and storing the page of the pico it is paired with. It asks the app for
// its own page when the host has no pairing to fetch with.
export const launchGetting = (shell: Shell) => {
  const pages = elementById("pages");
  registerColors();
  writeTokens(document.documentElement, Theme.defaults);
  Layer.launch(
    Layer.unwrap(
      Effect.gen(function* () {
        const pico = yield* Effect.flatMap(WhichPico, ({ now }) => now);
        if (pico._tag === "None" || pico._tag === "Unreadable") {
          yield* Effect.ignore(shell.pages.showInstalled(true));
          return Layer.empty;
        }
        const hasBar = yield* Effect.orElseSucceed(shell.pages.atRoot(true), () => false);
        const { status: updating, run } = yield* updateOf({
          pages: shell.pages,
          handover: atOnce,
          report: true,
          started: Effect.void,
        });
        const shownStatus = BrowserHost.mount(Getting, { hasBar }, elementById("getting")).pipe(
          Layer.provideMerge(updating),
          Layer.provide(PicoStatus),
          Layer.provide(OpenHosts.toLayer(() => Effect.ignore(shell.pages.showInstalled(true)))),
        );
        return run.pipe(
          Layer.provideMerge(shownStatus),
          Layer.provide(
            Layer.unwrap(
              Effect.map(connectionOf(pico, shell), ({ source }) => ConnectedPico(source)),
            ),
          ),
        );
      }),
    ).pipe(Layer.provide(WhichPico.layer(shell))),
  ).pipe(Effect.catchCause(failedToStart(shell.pages, pages)), Effect.runFork);
};
