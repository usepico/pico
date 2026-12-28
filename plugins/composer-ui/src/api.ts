import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as UiSchema from "effect/ui/UiSchema";
import { ActionName, Plugin } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";
import { UiHook, UiPlugin } from "@usepico/ui/client";

export const ComposerUiApi = Plugin.api("pico/composer-ui", {});

export const ComposerEvent = UiSchema.TaggedEnum({ NeedsWorkspace: { ask: Schema.Int } });

export const WorkspaceAnswer = Schema.Struct({
  ask: Schema.Int,
  outcome: Schema.Literals(["chosen", "withdrawn"]),
});

export class Composer extends Feature.Service<Composer>()("pico/composer-ui/composer", {
  props: Schema.Struct({ session: SessionId, answer: Schema.optionalKey(WorkspaceAnswer) }),
  events: ComposerEvent,
}) {}

// A panel's type is named like an action, <scope>/<plugin>/<name>, and belongs to that plugin.
export const Panel = Schema.Struct({ type: ActionName });
export type Panel = typeof Panel.Type;

const outsideOwnTypes = ({
  plugin,
  input,
  output,
}: UiHook.Ran<ReadonlyArray<Panel>>): string | undefined => {
  const known = new Set(input.map(({ type }) => type));
  const added = output.find(({ type }) => !known.has(type) && !type.startsWith(`${plugin}/`));
  if (added !== undefined)
    return `added a panel of type ${added.type}, which is outside ${plugin}/`;
  const repeated = output.find(({ type }, at) => output.findIndex((p) => p.type === type) !== at);
  return repeated === undefined ? undefined : `lists the panel type ${repeated.type} twice`;
};

export const Panels = UiHook.define({
  description:
    "The panels a composer shows above its message field, in order. The value starts empty. A handler may keep, reorder or drop any panel, and adds panels only of types under its own plugin name, such as acme/notes-ui/card for acme/notes-ui; a handler that adds a panel of another plugin's type, lists a type twice, throws or returns panels the schema rejects is skipped. Each panel shows by the PanelView of its type, which tells the composer by its events whether it takes the message field's place.",
  value: Schema.Array(Panel),
  onFailure: "skip",
  check: outsideOwnTypes,
});

// Takes: the panel is shown in place of the message field, which stays away until every panel that
// took the place has given it back. Gives: the panel no longer takes the place; focus says whether the
// message field gets the focus, as when the focus was inside the panel.
export const PanelEvent = UiSchema.TaggedEnum({
  Takes: {},
  Gives: { focus: Schema.Boolean },
});

declare const PanelViewType: unique symbol;
export interface PanelViewOf<T extends string> {
  readonly [PanelViewType]: T;
  readonly key: `feature/${T}/panel-view`;
}

const panelViewOf = <T extends string>(type: T) =>
  Feature.Service<PanelViewOf<T>>()(`${type}/panel-view`, {
    props: Schema.Struct({ session: SessionId }),
    events: PanelEvent,
  });

const panelViews = new Map<string, unknown>();

// The Feature that draws a panel of this type. The plugin that owns the type provides it.
export const PanelView = <const T extends string>(type: T): ReturnType<typeof panelViewOf<T>> => {
  const known = panelViews.get(type);
  if (known !== undefined) return known as ReturnType<typeof panelViewOf<T>>;
  const view = panelViewOf(type);
  panelViews.set(type, view);
  return view;
};

export const ComposerUi = UiPlugin.api("pico/composer-ui", {
  features: [Composer],
  hooks: { panels: Panels },
});
