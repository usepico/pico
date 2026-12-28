import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  followTitle,
  open,
  type Page,
  type picoDouble,
  plugin,
  setting,
  wait,
} from "./settings-ui.ts";

export const retention = setting(
  "pico/automation",
  "retentionDays",
  "Days to keep executions",
  Schema.Int,
  90,
);
export const address = setting("pico/relay", "url", "Address", Schema.NullOr(Schema.String), null);
export const models = plugin("pico/models");
export const fold = plugin("pico/fold");
export const waitingFold = plugin("pico/fold", [], { enabled: false, enabledAtStart: true });

export const switchOf = (page: Page, name: string) =>
  page.all("input[role=switch]").find((each) => each.getAttribute("aria-label") === name) as
    | HTMLInputElement
    | undefined;

export const value = (page: Page, key: string) =>
  (page.field(key) as HTMLInputElement | undefined)?.value;

// The two tabs of one window, over one pico, with the title each tab shows.
export const window = (pico: ReturnType<typeof picoDouble>) =>
  Effect.gen(function* () {
    const settings = yield* open(pico.layer, "settings");
    const plugins = yield* open(pico.layer, "plugins");
    const titles = {
      settings: yield* followTitle("settings"),
      plugins: yield* followTitle("plugins"),
    };
    yield* wait("1 second");
    return { settings, plugins, titles };
  });
