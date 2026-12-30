import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { UiPlugin } from "@usepico/ui/client";
import { commandsType, matchItems, openersType, openId, PaletteSource, pagesType } from "../api.ts";

const loaded = Stream.unwrap(Effect.map(UiPlugin.Loaded, ({ changes }) => changes));

const listable = (commands: ReadonlyArray<UiPlugin.Ready>) => {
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
          tab: { feature, props },
          run: Effect.succeed({ feature, props, where: "reveal" as const }),
        })),
      ),
    ),
});

const openers = PaletteSource(openersType).toLayer({
  search: (query, asker) =>
    asker === undefined
      ? Stream.make([])
      : Stream.unwrap(
          Effect.map(UiPlugin.Loaded, ({ openers }) =>
            Stream.map(openers, (listed) =>
              matchItems(
                query,
                listed.map(({ plugin, label, run }, at) => ({
                  id: `${plugin}/${label}/${at}`,
                  label,
                  run: Effect.as(run(asker.panel), null),
                })),
              ),
            ),
          ),
        ),
});

export const builtIn = Layer.mergeAll(commands, pages, openers);
