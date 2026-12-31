// The window's page with the start it had before presets, one blank Space: a handler of pico/ui/first-open
// that names no preset, as a user's plugin can add. test/pico.ts runs it for the tests that need an empty
// first Panel.
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Predicate from "effect/Predicate";
import { FirstOpen, type UiHook, UiPlugin } from "@usepico/ui/client";
import { deviceDb } from "@usepico/ui-page/browser";
import { importBeside } from "@usepico/ui-page/front-end";
import { launchWindow } from "@usepico/ui-desktop/window";

// The handlers of a plugin with one more, whether it gives them as a list or as a stream of lists.
const withHandler = (hooks: UiPlugin.AnyDefined["hooks"], handler: UiHook.Handler) =>
  Stream.isStream(hooks) ? Stream.map(hooks, (list) => [...list, handler]) : [...hooks, handler];

const blanked = (exports: unknown) =>
  Predicate.hasProperty(exports, "default") && UiPlugin.isDefined(exports.default)
    ? {
        ...exports,
        default: {
          ...exports.default,
          hooks: withHandler(
            exports.default.hooks,
            FirstOpen.on("final", () => null),
          ),
        },
      }
    : exports;

launchWindow({
  importEntry: (entry) => Effect.map(importBeside(entry), blanked),
  store: deviceDb,
});
