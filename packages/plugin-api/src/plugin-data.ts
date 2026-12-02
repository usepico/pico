import * as EffectContext from "effect/Context";

interface PluginDataShape {
  readonly dir: string;
}

export class PluginData extends EffectContext.Service<PluginData, PluginDataShape>()(
  "@pico/plugin-api/PluginData",
) {
  static readonly dir = PluginData.useSync((data) => data.dir);
}
