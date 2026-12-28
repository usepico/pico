import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as UiSchema from "effect/ui/UiSchema";
import { Plugin } from "@usepico/kernel-api";
import { UiHook, UiPlugin } from "@usepico/ui/client";

export const SettingsUiApi = Plugin.api("pico/settings-ui", {});

export class Settings extends Feature.Service<Settings>()("pico/settings-ui/settings", {
  props: Schema.Struct({}),
}) {}

export class Plugins extends Feature.Service<Plugins>()("pico/settings-ui/plugins", {
  props: Schema.Struct({}),
}) {}

const outsideOwnControls = ({
  plugin,
  input,
  output,
}: UiHook.Ran<Readonly<Record<string, string>>>): string | undefined => {
  const added = Object.entries(output).find(
    ([type, feature]) => input[type] !== feature && !feature.startsWith(`${plugin}/`),
  );
  return added === undefined
    ? undefined
    : `maps ${added[0]} to the Feature ${added[1]}, which is outside ${plugin}/`;
};

export const Controls = UiHook.define({
  description:
    "The Features that draw the control of a setting whose type has a name, which the Settings page asks for where a setting's type, or the type of its list items or of its nullable value, is a JSON Schema $ref to that name, such as pico/models/ModelRef. The value maps the name of the type to the name of a Feature that Control(name) makes, and starts empty. A handler adds entries only for Features under its own plugin name, such as acme/notes-color-ui/color; one that maps a name to a Feature of another plugin, throws or returns a value the schema rejects is skipped. When two handlers map one type, the later one in the hook's order wins. A type named like an action, scope/plugin/Name, that no entry names gets the JSON field, and so does one whose Feature is not provided or throws. Any other type gets the control its JSON Schema gives.",
  value: Schema.Record(Schema.String, Schema.String),
  onFailure: "skip",
  check: outsideOwnControls,
});

// A control gets the value as the Json the setting takes, null while the field is empty, whether null is a
// value of the setting, the type's JSON Schema with its $defs, and the ids of the elements that name and
// describe the row. It reports each edit as Changed with the new value, null when the user emptied it.
export const ControlEvent = UiSchema.TaggedEnum({ Changed: { value: Schema.Json } });

export const ControlProps = Schema.Struct({
  value: Schema.Json,
  nullable: Schema.Boolean,
  schema: Schema.Json,
  disabled: Schema.Boolean,
  invalid: Schema.Boolean,
  labelledBy: Schema.String,
  describedBy: Schema.String,
});

declare const ControlType: unique symbol;
export interface ControlOf<N extends string> {
  readonly [ControlType]: N;
  readonly key: `feature/${N}`;
}

const controlOf = <const N extends string>(name: N) =>
  Feature.Service<ControlOf<N>>()(name, { props: ControlProps, events: ControlEvent });

const controls = new Map<string, unknown>();

// The Feature that draws a control, named like a Feature of the plugin that owns it, such as
// acme/notes-color-ui/color. The same name gives the same Feature.
export const Control = <const N extends string>(name: N): ReturnType<typeof controlOf<N>> => {
  const known = controls.get(name);
  if (known !== undefined) return known as ReturnType<typeof controlOf<N>>;
  const control = controlOf(name);
  controls.set(name, control);
  return control;
};

export const SettingsUi = UiPlugin.api("pico/settings-ui", {
  features: [Settings, Plugins],
  hooks: { controls: Controls },
});
