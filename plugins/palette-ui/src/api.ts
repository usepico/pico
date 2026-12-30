import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { ActionName, Plugin } from "@usepico/kernel-api";
import { UiHook, UiPlugin } from "@usepico/ui/client";

import { PaletteSource } from "./key.ts";

export {
  type Asker,
  type Item,
  PaletteSource,
  type SourceImpl,
  type SourceService,
} from "./key.ts";
export { type Mark, matchItems } from "./match.ts";

export const PaletteUiApi = Plugin.api("pico/palette-ui", {});

export const Source = Schema.Struct({ type: ActionName, title: Schema.String });
export type Source = typeof Source.Type;

const outsideOwnTypes = ({
  plugin,
  input,
  output,
}: UiHook.Ran<ReadonlyArray<Source>>): string | undefined => {
  const known = new Set(input.map(({ type }) => type));
  const added = output.find(({ type }) => !known.has(type) && !type.startsWith(`${plugin}/`));
  if (added !== undefined)
    return `added a source of type ${added.type}, which is outside ${plugin}/`;
  const repeated = output.find(({ type }, at) => output.findIndex((s) => s.type === type) !== at);
  return repeated === undefined ? undefined : `lists the source type ${repeated.type} twice`;
};

export const commandsType = "pico/palette-ui/commands";
export const pagesType = "pico/palette-ui/pages";
export const openersType = "pico/palette-ui/openers";

export const baseSources: ReadonlyArray<Source> = [
  { type: ActionName.make(commandsType), title: "Commands" },
  { type: ActionName.make(pagesType), title: "Pages" },
];

export const Sources = UiHook.define({
  description:
    'The groups of the search box that Mod+K opens in the desktop window, in the order they show, each as { type, title }. The value starts with "Commands", which holds the commands that plugins offer, and "Pages", which holds the Features that plugins list in `tabs`. A group shows only the rows its source answers: the plugin whose name the type starts with provides the source with `PaletteSource(type).toLayer({ search })` in the `features` of its UI plugin. A handler may keep, reorder or drop any group, and adds groups only of types under its own plugin name, such as acme/notes-ui/notes for acme/notes-ui; a handler that adds a group of another plugin\'s type, lists a type twice, throws or returns groups the schema rejects is skipped. A group whose type no plugin provides shows nothing and is reported once as a warning.',
  value: Schema.Array(Source),
  onFailure: "skip",
  check: outsideOwnTypes,
});

export const baseNewTab: ReadonlyArray<Source> = [
  { type: ActionName.make(openersType), title: "New session" },
  { type: ActionName.make(pagesType), title: "Pages" },
];

export const NewTabSources = UiHook.define({
  description:
    'The groups of the search box that Mod+T, the + of a Panel and Open… of an empty Panel open in the desktop window as "New tab", in the order they show, each as { type, title }. The value starts with "New session", which holds the openers of the + menu such as New session, and "Pages". A pick opens its tab in the Panel that asked, always with where "reveal": a tab that is open already is shown where it is, and the `where` that an item\'s `run` answers is ignored. Groups, their sources and the rules for adding one are those of pico/palette-ui/sources, which Mod+K uses: a source is provided once and listed in either hook or both. After the other handlers, pico/palette-ui moves "New session" to the front when it is still listed; a handler at stage "final" may reorder again.',
  value: Schema.Array(Source),
  onFailure: "skip",
  check: outsideOwnTypes,
});

export class PaletteBox extends Feature.Service<PaletteBox>()("pico/palette-ui/box", {
  props: Schema.Struct({}),
}) {}

export const PaletteUi = UiPlugin.api("pico/palette-ui", {
  features: [
    PaletteBox,
    PaletteSource(commandsType),
    PaletteSource(pagesType),
    PaletteSource(openersType),
  ],
  hooks: { sources: Sources, "new-tab": NewTabSources },
});

export const openId = "pico/palette-ui/open";
export const newTabId = "pico/palette-ui/box";
export const openTabId = "pico/ui/open-tab";
