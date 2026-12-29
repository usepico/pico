import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { UiPlugin } from "@usepico/ui/client";
import { commandsType, matchItems, openId, PaletteSource, pagesType } from "../api.ts";

const loaded = Stream.unwrap(Effect.map(UiPlugin.Loaded, ({ changes }) => changes));

// A command shows by its label, so those of one plugin with one label, such as the nine of Go to tab, have
// nothing to tell them apart and are all left out.
export const listable = (commands: ReadonlyArray<UiPlugin.Ready>) => {
  const sameLabel = (a: UiPlugin.Ready, b: UiPlugin.Ready) =>
    a.plugin === b.plugin && a.label === b.label;
  return commands.filter(
    (command) =>
      command.id !== openId && commands.filter((other) => sameLabel(command, other)).length === 1,
  );
};

const commands = PaletteSource(commandsType).toLayer({
  search: (query) =>
    Stream.map(loaded, ({ commands }) =>
      matchItems(
        query,
        listable(commands).map((command) => ({
          id: command.id,
          label: command.label,
          run: Effect.as(command.run, null),
        })),
      ),
    ),
});

const pages = PaletteSource(pagesType).toLayer({
  search: (query) =>
    Stream.map(loaded, ({ tabs }) =>
      matchItems(
        query,
        tabs.map(({ feature, props, title }) => ({
          id: feature,
          label: title,
          run: Effect.succeed({ feature, props, where: "reveal" as const }),
        })),
      ),
    ),
});

export const builtIn = Layer.mergeAll(commands, pages);
