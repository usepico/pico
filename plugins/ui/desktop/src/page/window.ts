import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import { PageContent } from "@usepico/page-build/page";
import { Icons } from "@usepico/ui/client";
import {
  DraftsLive,
  type DeviceStore,
  type OpenRequest,
  shownTabs,
} from "@usepico/ui-page/front-end";
import { writeIcons } from "@usepico/ui-page/icons";
import { showIcons } from "@usepico/ui-page/show-icons";
import { homeKeys } from "@usepico/ui-page/launch";
import { registerColors, rememberedTokens, showTheme, writeTokens } from "@usepico/ui-page/theme";
import { launchIn } from "../launch.ts";
import { showLayout } from "./layout/spaces.ts";
import { FrontEnd, type ImportEntry } from "./service/front-end.ts";
import { Shell } from "./view/shell.ts";

const elementById = (id: string) => {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`index.html has no #${id} element`);
  return element;
};

// Shows the theme this home showed last, or pico/ui's default, and the default icons at once, then the Spaces,
// Panels and tabs in #layout, the connection line in #root, at the end of the strip, and the theme, icons and
// stylesheets of the plugins.
export const launchWindow = ({
  importEntry,
  store,
}: {
  readonly importEntry: ImportEntry;
  readonly store: DeviceStore;
}) => {
  const root = elementById("root");
  const layout = elementById("layout");
  const content = Schema.decodeSync(PageContent)(elementById("content").textContent);
  const launch = launchIn(location.search);
  const home = homeKeys(launch);
  registerColors();
  const written = writeTokens(document.documentElement, rememberedTokens(home));
  writeIcons(Icons.defaults);
  Layer.launch(
    Layer.unwrap(
      Effect.map(Effect.all([Queue.unbounded<OpenRequest>(), shownTabs]), ([requests, tabs]) =>
        Layer.mergeAll(
          BrowserHost.mount(Shell, {}, root),
          Layer.effectDiscard(Effect.provide(showLayout(layout, requests, tabs, root), DraftsLive)),
          Layer.effectDiscard(showTheme(document.documentElement, written, home)),
          Layer.effectDiscard(showIcons),
        ).pipe(
          Layer.provide(
            FrontEnd({
              launch,
              origin: location.origin,
              store,
              content,
              importEntry,
              reload: () => location.reload(),
              requests,
              tabs,
            }),
          ),
        ),
      ),
    ),
  ).pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        const failure = document.createElement("p");
        failure.className = "pico-failure";
        failure.setAttribute("role", "alert");
        failure.textContent = `pico could not start: ${Cause.pretty(cause)}`;
        const bar = document.createElement("div");
        bar.className = "pico-bar";
        layout.replaceChildren(bar, failure);
      }),
    ),
    Effect.runFork,
  );
};
