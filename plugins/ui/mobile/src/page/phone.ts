import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Query from "effect/ui/Query";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import { Theme } from "@usepico/ui/client";
import {
  DraftsLive,
  type DeviceStore,
  type ImportBundle,
  type OpenRequest,
  shownTabs,
} from "@usepico/ui-page/front-end";
import { registerColors, showTheme, writeTokens } from "@usepico/ui-page/theme";
import { FrontEnd, type ShownPico } from "./service/front-end.ts";
import { type Asked, askPairing, neverAsked, Pairing } from "./service/pairing.ts";
import { type Shell, WhichPico } from "./service/which-pico.ts";
import { showStack } from "./stack/pages.ts";
import { PairPage } from "./view/pair.ts";
import { Status } from "./view/status.ts";

const elementById = (id: string) => {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`index.html has no #${id} element`);
  return element;
};

interface Phone {
  readonly shell: Shell;
  readonly importBundle: ImportBundle;
  readonly store: DeviceStore;
}

// The stack of pages under the bar, the connection's status, and the theme and stylesheets of the plugins.
const front = (
  { shell, importBundle, store }: Phone,
  pico: ShownPico,
  asked: Asked,
  written: ReturnType<typeof writeTokens>,
) =>
  Layer.unwrap(
    Effect.map(Effect.all([Queue.unbounded<OpenRequest>(), shownTabs]), ([requests, tabs]) =>
      Layer.mergeAll(
        BrowserHost.mount(Status, {}, elementById("status")),
        Layer.effectDiscard(
          Effect.provide(
            showStack(
              {
                bar: elementById("bar"),
                pages: elementById("pages"),
                pair: () => Effect.runFork(askPairing(asked, null)),
              },
              requests,
              tabs,
            ),
            DraftsLive,
          ),
        ),
        Layer.effectDiscard(showTheme(document.documentElement, written)),
      ).pipe(Layer.provide(FrontEnd({ pico, shell, store, importBundle, requests, tabs }))),
    ),
  );

// Shows pico/ui's default theme at once, then the pico this phone is for, or the pairing page while there
// is none.
export const launchPhone = (phone: Phone) => {
  const pages = elementById("pages");
  registerColors();
  const written = writeTokens(document.documentElement, Theme.defaults);
  Layer.launch(
    Layer.unwrap(
      Effect.gen(function* () {
        const pico = yield* Effect.flatMap(WhichPico, ({ now }) => now);
        const asked = yield* neverAsked;
        const deviceName = yield* phone.shell.deviceName;
        const alone = pico._tag === "None" || pico._tag === "Unreadable";
        const pair = BrowserHost.mount(PairPage, { alone, deviceName }, elementById("pair")).pipe(
          Layer.provide(Query.layer()),
        );
        return (
          pico._tag === "None" || pico._tag === "Unreadable"
            ? pair
            : Layer.merge(pair, front(phone, pico, asked, written))
        ).pipe(Layer.provide(Pairing(phone.shell, asked)));
      }),
    ).pipe(Layer.provide(WhichPico.layer(phone.shell))),
  ).pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        pages.textContent = `pico could not start: ${Cause.pretty(cause)}`;
      }),
    ),
    Effect.runFork,
  );
};
