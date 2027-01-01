import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Query from "effect/ui/Query";
import { Theme } from "@usepico/ui/client";
import { registerColors, writeTokens } from "@usepico/ui-page/theme";
import { elementById } from "../page/phone.ts";
import { Hosts, type AppShell, neverAsked } from "./service/hosts.ts";
import { BarPage } from "./view/bar.ts";
import { glideIcons } from "./view/bar-motion.ts";
import { keepSheetFocus } from "./view/sheet-focus.ts";
import { HostsPage } from "./view/hosts.ts";
import { PairPage } from "./view/pair.ts";

// The app's own page: the start screen and the Hosts screen, with the form that adds a host over them. It has no page of
// a host in it, and no host's page has it.
export const launchApp = (shell: AppShell) => {
  registerColors();
  glideIcons(elementById("switcher"));
  keepSheetFocus(elementById("switcher"));
  writeTokens(document.documentElement, Theme.defaults);
  Layer.launch(
    Layer.unwrap(
      Effect.gen(function* () {
        const asked = yield* neverAsked;
        const deviceName = yield* shell.deviceName;
        return Layer.mergeAll(
          BrowserHost.mount(HostsPage, {}, elementById("hosts")),
          BrowserHost.mount(PairPage, { deviceName }, elementById("pair")),
          BrowserHost.mount(BarPage, {}, elementById("switcher")),
        ).pipe(Layer.provide(Hosts(shell, asked)), Layer.provide(Query.layer()));
      }),
    ),
  ).pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        elementById("hosts").textContent = `The app could not start: ${String(cause)}`;
      }),
    ),
    Effect.runFork,
  );
};
