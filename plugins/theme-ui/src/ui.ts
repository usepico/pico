import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { SettingsApi } from "@usepico/settings/api";
import { Daemon, Theme, UiPlugin } from "@usepico/ui/client";
import { ThemeName, ThemeUi, themeKey } from "./api.ts";
import { themes } from "./themes.ts";

export default UiPlugin.define(ThemeUi, {
  hooks: Stream.unwrap(
    Effect.map(Daemon, (daemon) =>
      daemon.subscribe(SettingsApi.actions.watch, { keys: [themeKey] }).pipe(
        Stream.map((values) => Schema.decodeUnknownSync(ThemeName)(values[themeKey])),
        Stream.changes,
        Stream.map((name) => [Theme.on("init", (tokens) => ({ ...tokens, ...themes[name] }))]),
        Stream.orDie,
      ),
    ),
  ),
});
